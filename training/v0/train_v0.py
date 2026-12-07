# %% [markdown]
# # שומר עיניים – אימון מודל v0: "יש כאן דמות אדם (בכל צורה)?"
#
# **מה המחברת עושה** (ראו `docs/MODEL_PLAN.md` במאגר):
# 1. צילומים מ-COCO 2017 (תווית ידנית: יש/אין אדם). שליליים "חשודים" מסוננים ע"י המורה.
# 2. איורים/ציורים/אייקונים מוויקישיתוף, שהמורה (CLIP ViT-L/14) נותן להם ציון.
#    **לא** משתמשים בשאילתות או בקבצים של סט ההשוואה (bench), כדי שהמדידה תהיה הוגנת.
# 3. (אם יש מפתח) "שליליים קשים" מתמונות שהבודק האוטומטי ראה באתרים.
# 4. אימון MobileNetV3 קטן ← בחירת סף שתופס ≥99% מהאנשים באימות ← ייצוא ONNX.
# 5. שמירת המודל והמדדים (בלי תמונות) ב-/kaggle/working, ואם יש מפתח, גם במאגר הפרטי (ענף model-v0).
#
# **הגדרות ב-Kaggle:** Accelerator = GPU (T4 או P100), Internet = On.
# **סוד (אופציונלי):** Add-ons ← Secrets ← `REPORTS_TOKEN` (מפתח עם כתיבה ל-leveitavotam/shomer-einayim-reports).
# **שום תמונה לא נשמרת:** הכול ב-/kaggle/temp ונמחק בסוף ההרצה.

# %%
CFG = dict(
    n_coco_pos=15000,          # צילומים עם אנשים
    n_coco_neg=15000,          # צילומים בלי אנשים
    commons_per_query=120,     # תמונות לכל שאילתת ויקישיתוף
    img=224,
    backbone='mobilenetv3_large_100',
    epochs=6,
    batch=128,
    lr=1e-3,
    pos_weight=2.0,            # טעות על תמונה עם אדם "עולה" פי 2
    target_recall=0.99,
    teacher='openai/clip-vit-large-patch14',
    seed=1,
)
import os, sys, json, time, random, math, io, glob, shutil, subprocess, hashlib
random.seed(CFG['seed'])
TEMP = '/kaggle/temp/se'
OUT = '/kaggle/working/model-v0'
os.makedirs(TEMP, exist_ok=True)
os.makedirs(OUT, exist_ok=True)
LOG = []
def log(*a):
    s = ' '.join(str(x) for x in a)
    print(s, flush=True)
    LOG.append(s)

# %%
# מפתח למאגר הפרטי (לא חובה)
TOKEN = None
try:
    from kaggle_secrets import UserSecretsClient
    TOKEN = UserSecretsClient().get_secret('REPORTS_TOKEN')
    log('REPORTS_TOKEN: found')
except Exception as e:
    log('REPORTS_TOKEN: not available (results stay in /kaggle/working)')

import torch
DEV = 'cuda' if torch.cuda.is_available() else 'cpu'
log('device:', DEV, torch.cuda.get_device_name(0) if DEV == 'cuda' else '')

# %% [markdown]
# ## 1. COCO 2017

# %%
# עדיף לצרף את המאגר דרך Add Input (awsaf49/coco-2017-dataset) – אז הוא כבר תחת /kaggle/input
cands = glob.glob('/kaggle/input/**/person_keypoints_train2017.json', recursive=True)
if cands:
    coco_root = cands[0].split('/annotations')[0].rsplit('/', 1)[0]
else:
    import kagglehub
    coco_root = kagglehub.dataset_download('awsaf49/coco-2017-dataset')
    cands = glob.glob(os.path.join(coco_root, '**', 'person_keypoints_train2017.json'), recursive=True)
assert cands, 'COCO annotations not found under ' + coco_root
ann_dir = os.path.dirname(cands[0])
img_dir = [d for d in glob.glob(os.path.join(coco_root, '**', 'train2017'), recursive=True) if os.path.isdir(d) and 'annotations' not in d][0]
log('COCO images:', img_dir)

person = json.load(open(os.path.join(ann_dir, 'person_keypoints_train2017.json')))
person_ids = {a['image_id'] for a in person['annotations']}
captions = json.load(open(os.path.join(ann_dir, 'captions_train2017.json')))
all_imgs = {im['id']: im['file_name'] for im in captions['images']}
pos_ids = [i for i in all_imgs if i in person_ids]
neg_ids = [i for i in all_imgs if i not in person_ids]
random.shuffle(pos_ids); random.shuffle(neg_ids)
coco = ([{'path': os.path.join(img_dir, all_imgs[i]), 'label': 1.0, 'src': 'coco'} for i in pos_ids[:CFG['n_coco_pos']]] +
        [{'path': os.path.join(img_dir, all_imgs[i]), 'label': 0.0, 'src': 'coco'} for i in neg_ids[:CFG['n_coco_neg']]])
del person, captions
log('COCO:', len(pos_ids), 'with people,', len(neg_ids), 'without; using', len(coco))

# %% [markdown]
# ## 2. ויקישיתוף (בלי שאילתות/קבצים של סט ההשוואה)

# %%
import requests
from concurrent.futures import ThreadPoolExecutor
UA = 'ShomerEinayimTraining/0.1 (https://github.com/leveitavotam/shomer-einayim-plus)'

# השאילתות של סט ההשוואה (tools/clip-eval/build-set.mjs) – רק כדי להוציא את הקבצים שלהן
BENCH_Q = ['human anatomy diagram', 'human body illustration', 'person line drawing', 'people clipart', 'person silhouette',
           'pictogram person', 'cartoon person', 'fashion illustration', 'portrait drawing', 'people infographic',
           'company logo svg', 'icon set', 'food packaging', 'kitchen utensil', 'world map', 'bar chart',
           'landscape painting', 'electronic device product', 'flag', 'building architecture drawing']
# שאילתות האימון – שונות, ומגוונות לשני הכיוונים
TRAIN_Q = [
    # עם דמויות (בכל סגנון)
    'medical illustration body', 'muscle anatomy drawing', 'skeleton human drawing', 'stick figure', 'figure drawing sketch',
    'comic strip characters', 'animated character', 'vector people', 'avatar icon person', 'user icon',
    'restroom sign', 'pedestrian sign', 'safety sign person', 'woodcut people', 'engraving portrait',
    'watercolor portrait', 'oil painting people', 'renaissance painting', 'children book illustration', 'manga drawing',
    'mannequin', 'statue sculpture person', 'shadow silhouette people', 'crowd illustration', 'sports pictogram',
    # בלי דמויות
    'product photo white background', 'cosmetics bottle', 'flour package', 'grocery product', 'shoe product photo',
    'furniture photo', 'car side view', 'house exterior', 'mountain landscape photo', 'flower macro',
    'cat photo', 'bird photo', 'food dish photo', 'fruit vegetables', 'abstract pattern',
    'texture background', 'diagram flowchart', 'line chart', 'city map', 'floor plan',
    'circuit board', 'tools hardware', 'kitchen appliance', 'logo emblem', 'coat of arms',
    'arrow icon', 'weather icon', 'emoji object', 'mathematics diagram', 'chemistry structure',
]

def commons_search(q, n):
    u = 'https://commons.wikimedia.org/w/api.php'
    out, cont = [], {}
    while len(out) < n:
        params = dict(action='query', format='json', generator='search', gsrnamespace='6',
                      gsrsearch=f'{q} filetype:bitmap|drawing', gsrlimit=str(min(50, n - len(out))),
                      prop='imageinfo', iiprop='url|mime', iiurlwidth='336', **cont)
        r = requests.get(u, params=params, headers={'user-agent': UA}, timeout=30)
        if r.status_code != 200:
            break
        j = r.json()
        for p in (j.get('query', {}).get('pages', {}) or {}).values():
            ii = (p.get('imageinfo') or [{}])[0]
            if ii.get('thumburl') and any(m in ii.get('mime', '') for m in ('png', 'jpeg', 'svg', 'webp')):
                out.append((p['title'], ii['thumburl']))
        if 'continue' not in j:
            break
        cont = {k: v for k, v in j['continue'].items()}
        time.sleep(0.3)
    return out

bench_titles = set()
for q in BENCH_Q:
    for t, _ in commons_search(q, 60):
        bench_titles.add(t)
log('bench titles excluded:', len(bench_titles))

commons = []
seen = set()
for q in TRAIN_Q:
    for t, url in commons_search(q, CFG['commons_per_query']):
        if t in bench_titles or url in seen:
            continue
        seen.add(url)
        commons.append({'url': url, 'query': q, 'src': 'commons'})
log('commons candidates:', len(commons))

def download(item, folder):
    name = hashlib.sha1(item['url'].encode()).hexdigest()[:16] + '.img'
    path = os.path.join(folder, name)
    headers = {'user-agent': UA}
    if item.get('page'):
        headers['referer'] = item['page']
    for attempt in range(5):
        try:
            r = requests.get(item['url'], headers=headers, timeout=20)
            if r.status_code in (429, 503):
                time.sleep(2 + attempt * 3); continue
            if r.status_code != 200:
                return None
            open(path, 'wb').write(r.content)
            item['path'] = path
            return item
        except Exception:
            time.sleep(1)
    return None

cdir = os.path.join(TEMP, 'commons'); os.makedirs(cdir, exist_ok=True)
with ThreadPoolExecutor(4) as ex:
    commons = [x for x in ex.map(lambda it: download(it, cdir), commons) if x]
log('commons downloaded:', len(commons))

# %% [markdown]
# ## 3. שליליים קשים מהבודק האוטומטי (אם יש מפתח)

# %%
hard = []
if TOKEN:
    rdir = os.path.join(TEMP, 'site-results')
    rc = subprocess.run(['git', 'clone', '-q', '--depth', '1', '-b', 'results',
                         f'https://x-access-token:{TOKEN}@github.com/leveitavotam/shomer-einayim-reports.git', rdir],
                        capture_output=True, text=True)
    if rc.returncode == 0 and os.path.exists(os.path.join(rdir, 'report.json')):
        rep = json.load(open(os.path.join(rdir, 'report.json')))
        for s in rep['sites']:
            for e in s.get('log', []):
                sec = e.get('second') or {}
                # רק מה שהמודל הנוכחי חסם, והמורה הגדול (DETR) לא ראה בו אדם
                if e.get('url', '').startswith('http') and not e.get('ok') and sec.get('person', 1) < 0.05:
                    hard.append({'url': e['url'], 'page': e.get('page'), 'src': 'hardneg'})
        hdir = os.path.join(TEMP, 'hard'); os.makedirs(hdir, exist_ok=True)
        with ThreadPoolExecutor(4) as ex:
            hard = [x for x in ex.map(lambda it: download(it, hdir), hard) if x]
    shutil.rmtree(rdir, ignore_errors=True)
log('hard negatives:', len(hard))

# %% [markdown]
# ## 4. המורה: CLIP ViT-L/14 נותן ציון "יש דמות אדם" לאיורים ולשליליים

# %%
from PIL import Image, ImageFile
ImageFile.LOAD_TRUNCATED_IMAGES = True
from transformers import CLIPModel, CLIPProcessor

POS = ['a photo of a person', 'a drawing of a person', 'an illustration of the human body', 'an anatomy diagram of a human',
       'a silhouette of a person', 'a cartoon character', 'a pictogram of a person', 'a woman', 'a man', 'a group of people',
       'a face', 'a statue of a person', 'a painting of people', 'a stick figure']
NEG = ['a logo', 'an icon of an object', 'a product package', 'food', 'a kitchen utensil', 'a map', 'a chart', 'text', 'a landscape',
       'an animal', 'a building', 'a flag', 'an electronic device', 'an abstract pattern', 'an object', 'a vehicle', 'a plant']

def load_rgb(path):
    im = Image.open(path)
    im.load()
    if im.mode in ('RGBA', 'LA', 'P'):
        im = im.convert('RGBA')
        bg = Image.new('RGBA', im.size, (255, 255, 255, 255))
        im = Image.alpha_composite(bg, im)
    return im.convert('RGB')

teacher = CLIPModel.from_pretrained(CFG['teacher'], torch_dtype=torch.float16).to(DEV).eval()
tproc = CLIPProcessor.from_pretrained(CFG['teacher'])
TXT = tproc(text=POS + NEG, return_tensors='pt', padding=True).to(DEV)

def teacher_scores(items, bs=64):
    out = []
    for i in range(0, len(items), bs):
        ims, ok = [], []
        for it in items[i:i + bs]:
            try:
                ims.append(load_rgb(it['path'])); ok.append(it)
            except Exception:
                pass
        if not ims:
            continue
        with torch.no_grad():
            # מעבר מלא (טקסט+תמונה) – עמיד לשינויי API בין גרסאות transformers
            px = tproc(images=ims, return_tensors='pt')['pixel_values'].to(DEV, torch.float16)
            o = teacher(input_ids=TXT['input_ids'], attention_mask=TXT['attention_mask'], pixel_values=px)
            p = o.logits_per_image.float().softmax(-1)[:, :len(POS)].sum(-1).cpu().tolist()
        for it, s in zip(ok, p):
            it['teacher'] = s
            out.append(it)
    return out

t0 = time.time()
commons = teacher_scores(commons)
hard = teacher_scores(hard)
coco_neg = teacher_scores([x for x in coco if x['label'] == 0])
log(f'teacher done in {time.time() - t0:.0f}s')

# %% [markdown]
# ## 5. בניית סט האימון

# %%
def to_label(p):
    # המורה בטוח ← תווית; לא בטוח ← לא משתמשים (עדיף לא ללמד מתוויות מפוקפקות)
    if p >= 0.7: return 1.0
    if p <= 0.15: return 0.0
    return None

data = [x for x in coco if x['label'] == 1]
dropped_coco = 0
for x in coco_neg:
    if x['teacher'] > 0.5:       # ב-COCO "בלי אנשים" יש לפעמים פוסטר/פסל/ציור של אדם – לא מלמדים שזה "אין"
        dropped_coco += 1
        continue
    data.append(x)
for x in commons:
    lab = to_label(x['teacher'])
    if lab is not None:
        data.append({**x, 'label': lab})
for x in hard:
    if x['teacher'] <= 0.1:
        data.append({**x, 'label': 0.0})
random.shuffle(data)
log('dropped suspicious COCO negatives:', dropped_coco)
by = {}
for x in data:
    k = (x['src'], int(x['label']))
    by[k] = by.get(k, 0) + 1
log('train data:', by)

# חלוקה לאימון/אימות (10%), בנפרד לכל מקור
val = [x for i, x in enumerate(data) if i % 10 == 0]
train = [x for i, x in enumerate(data) if i % 10 != 0]

# %% [markdown]
# ## 6. אימון התלמיד

# %%
import timm
import torch.nn as nn
from torch.utils.data import Dataset, DataLoader
import torchvision.transforms as Tv

MEAN, STD = (0.485, 0.456, 0.406), (0.229, 0.224, 0.225)
tf_train = Tv.Compose([
    Tv.RandomResizedCrop(CFG['img'], scale=(0.6, 1.0), ratio=(0.6, 1.6)),
    Tv.RandomHorizontalFlip(),
    Tv.RandomApply([Tv.ColorJitter(0.3, 0.3, 0.3, 0.05)], p=0.6),
    Tv.RandomGrayscale(p=0.15),
    Tv.ToTensor(),
    Tv.Normalize(MEAN, STD),
])
tf_eval = Tv.Compose([Tv.Resize((CFG['img'], CFG['img'])), Tv.ToTensor(), Tv.Normalize(MEAN, STD)])

class DS(Dataset):
    def __init__(self, items, tf): self.items, self.tf = items, tf
    def __len__(self): return len(self.items)
    def __getitem__(self, i):
        it = self.items[i]
        try:
            im = load_rgb(it['path'])
        except Exception:
            im = Image.new('RGB', (CFG['img'], CFG['img']), (255, 255, 255))
        return self.tf(im), torch.tensor(it['label'], dtype=torch.float32)

dl_tr = DataLoader(DS(train, tf_train), batch_size=CFG['batch'], shuffle=True, num_workers=4, drop_last=True, pin_memory=True)
dl_va = DataLoader(DS(val, tf_eval), batch_size=CFG['batch'], shuffle=False, num_workers=4)

del teacher
torch.cuda.empty_cache()
model = timm.create_model(CFG['backbone'], pretrained=True, num_classes=1).to(DEV)
opt = torch.optim.AdamW(model.parameters(), lr=CFG['lr'], weight_decay=0.02)
steps = CFG['epochs'] * len(dl_tr)
sched = torch.optim.lr_scheduler.OneCycleLR(opt, max_lr=CFG['lr'], total_steps=steps, pct_start=0.1)
lossf = nn.BCEWithLogitsLoss(pos_weight=torch.tensor(CFG['pos_weight'], device=DEV))
scaler = torch.cuda.amp.GradScaler(enabled=DEV == 'cuda')

def evaluate():
    model.eval()
    ps, ys = [], []
    with torch.no_grad():
        for x, y in dl_va:
            with torch.autocast(DEV, enabled=DEV == 'cuda'):
                ps += torch.sigmoid(model(x.to(DEV)).squeeze(1)).float().cpu().tolist()
            ys += y.tolist()
    model.train()
    return ps, ys

for ep in range(CFG['epochs']):
    t0, tot, n = time.time(), 0.0, 0
    for x, y in dl_tr:
        x, y = x.to(DEV, non_blocking=True), y.to(DEV, non_blocking=True)
        with torch.autocast(DEV, enabled=DEV == 'cuda'):
            loss = lossf(model(x).squeeze(1), y)
        opt.zero_grad(set_to_none=True)
        scaler.scale(loss).backward()
        scaler.step(opt); scaler.update(); sched.step()
        tot += loss.item() * len(y); n += len(y)
    ps, ys = evaluate()
    pos = sorted(p for p, y in zip(ps, ys) if y == 1)
    thr = pos[int((1 - CFG['target_recall']) * len(pos))] if pos else 0.5
    fp = sum(1 for p, y in zip(ps, ys) if y == 0 and p >= thr) / max(1, sum(1 for y in ys if y == 0))
    log(f'epoch {ep + 1}: loss {tot / n:.4f}  thr@{CFG["target_recall"]:.0%} {thr:.3f}  false-block {fp:.1%}  ({time.time() - t0:.0f}s)')

# %% [markdown]
# ## 7. מדדים סופיים ובחירת סף

# %%
ps, ys = evaluate()
for it, p in zip(val, ps):
    it['pred'] = p
pos = sorted(p for p, y in zip(ps, ys) if y == 1)
metrics = {'cfg': CFG, 'train_counts': {f'{k[0]}:{k[1]}': v for k, v in by.items()}, 'n_val': len(val)}
for target in (0.95, 0.98, 0.99, 1.0):
    thr = pos[min(len(pos) - 1, int((1 - target) * len(pos)))] if pos else 0.5
    row = {'thr': thr}
    for src in ('coco', 'commons', 'hardneg'):
        v = [it for it in val if it['src'] == src]
        P = [it for it in v if it['label'] == 1]; N = [it for it in v if it['label'] == 0]
        row[src] = {'recall': sum(it['pred'] >= thr for it in P) / max(1, len(P)) if P else None,
                    'false_block': sum(it['pred'] >= thr for it in N) / max(1, len(N)) if N else None,
                    'n_pos': len(P), 'n_neg': len(N)}
    metrics[f'at_recall_{int(target * 100)}'] = row
    log(f'target {target:.0%}: thr {thr:.3f}', json.dumps({k: v for k, v in row.items() if k != 'thr'}))
metrics['threshold'] = metrics['at_recall_99']['thr']

# %% [markdown]
# ## 8. ייצוא ONNX (קלט: RGB 0..1 בגודל 224×224, פלט: הסתברות "יש אדם")

# %%
class Export(nn.Module):
    def __init__(self, m):
        super().__init__()
        self.m = m
        self.register_buffer('mean', torch.tensor(MEAN).view(1, 3, 1, 1))
        self.register_buffer('std', torch.tensor(STD).view(1, 3, 1, 1))
    def forward(self, x):
        return torch.sigmoid(self.m((x - self.mean) / self.std))

exp = Export(model.eval().float().cpu())
dummy = torch.rand(1, 3, CFG['img'], CFG['img'])
onnx_path = os.path.join(OUT, 'person_any_v0.onnx')
kw = dict(input_names=['image'], output_names=['p_person'], dynamic_axes={'image': {0: 'n'}, 'p_person': {0: 'n'}}, opset_version=17)
try:
    torch.onnx.export(exp, dummy, onnx_path, dynamo=False, **kw)
except TypeError:
    torch.onnx.export(exp, dummy, onnx_path, **kw)
torch.save(model.state_dict(), os.path.join(OUT, 'person_any_v0.pt'))
metrics['onnx_mb'] = round(os.path.getsize(onnx_path) / 1e6, 2)
json.dump(metrics, open(os.path.join(OUT, 'metrics.json'), 'w'), indent=1)
open(os.path.join(OUT, 'log.txt'), 'w').write('\n'.join(LOG))
log('saved:', os.listdir(OUT), 'onnx MB:', metrics['onnx_mb'])

# %% [markdown]
# ## 9. שמירה במאגר הפרטי (ענף model-v0) ומחיקת התמונות

# %%
if TOKEN:
    cmds = [
        ['git', 'init', '-q'], ['git', 'checkout', '-q', '-b', 'model-v0'], ['git', 'add', '-A'],
        ['git', '-c', 'user.name=kaggle', '-c', 'user.email=kaggle@users.noreply.github.com', 'commit', '-q', '-m', 'model v0'],
        ['git', 'push', '-q', '-f', f'https://x-access-token:{TOKEN}@github.com/leveitavotam/shomer-einayim-reports.git', 'model-v0'],
    ]
    for c in cmds:
        r = subprocess.run(c, cwd=OUT, capture_output=True, text=True)
        if r.returncode:
            print('git step failed:', c[:3], r.stderr.replace(TOKEN, '***')[:300])
            break
    else:
        print('pushed to private repo, branch model-v0')
    shutil.rmtree(os.path.join(OUT, '.git'), ignore_errors=True)
shutil.rmtree(TEMP, ignore_errors=True)
print('temporary images deleted')
