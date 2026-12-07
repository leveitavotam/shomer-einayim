# %% [markdown]
# # שומר עיניים – אימון מודל v1: "יש כאן דמות אדם (בכל צורה)?"
#
# **מה השתנה מ-v0** (הלקחים מ-bench, ראו `docs/MODEL_PLAN.md`):
# 1. **COCO:** תמונות שכל האנשים בהן זעירים לא משמשות (לא "יש" ולא "אין"). בתוסף, חלוקה לאריחים מטפלת בהן.
# 2. **איורים:** הרבה יותר שאילתות בוויקישיתוף, בשני הכיוונים.
# 3. **אימות הוגן:** חמישית מהשאילתות מוחזקת בצד ולא משמשת לאימון. כך המדד באימות דומה למה שנראה ב-bench.
#    ב-v0 האימות היה מאותן שאילתות, ולכן הראה 15% חסימות שגויות כשבפועל היו 69%.
# 4. **"ציורים" מצילומים:** חלק מצילומי COCO מוצגים למודל כקווי מתאר, צבעים שטוחים או שחור-לבן,
#    כדי שילמד צורה של אדם ולא מרקם של צילום.
# 5. **תוויות רכות:** איור שהמורה לא בטוח לגביו לא נזרק, אלא נלמד עם הציון של המורה.
# 6. **רזולוציה 288** במקום 224.
# 7. **מטמון:** רשימת קבצי ויקישיתוף וציוני המורה (בלי תמונות!) נשמרים במאגר הפרטי (ענף `train-cache`),
#    כך שבסבב הבא לא מחפשים ולא מחשבים אותם מחדש.
# 8. הדפסות התקדמות באחוזים.
#
# **הגדרות ב-Kaggle:** Accelerator = GPU (T4 או P100), Internet = On, Input = awsaf49/coco-2017-dataset.
# **סוד:** Add-ons ← Secrets ← `REPORTS_TOKEN` (כמו בפעם הקודמת).
# **שום תמונה לא נשמרת:** הכול ב-/kaggle/temp ונמחק בסוף ההרצה.

# %%
CFG = dict(
    version='v1',
    n_coco_pos=15000,
    n_coco_neg=15000,
    min_person_area=0.01,      # האדם הגדול בתמונה תופס לפחות 1% מהשטח...
    min_person_side=0.15,      # ...ולפחות 15% מהגובה או מהרוחב
    commons_per_query=100,
    val_query_every=5,         # כל שאילתה חמישית מוחזקת לאימות
    style_p=0.3,               # הסיכוי שצילום יוצג כ"ציור"
    img=288,
    backbone='mobilenetv3_large_100',
    epochs=10,
    batch=96,
    lr=1e-3,
    pos_weight=2.0,
    target_recall=0.99,
    teacher='openai/clip-vit-large-patch14',
    seed=1,
)
import os, sys, json, time, random, math, io, glob, shutil, subprocess, hashlib
random.seed(CFG['seed'])
V = CFG['version']
TEMP = '/kaggle/temp/se'
OUT = f'/kaggle/working/model-{V}'
CACHE = '/kaggle/working/train-cache'
os.makedirs(TEMP, exist_ok=True)
os.makedirs(OUT, exist_ok=True)
LOG = []
T_START = time.time()
def log(*a):
    s = f'[{(time.time() - T_START) / 60:5.1f} min] ' + ' '.join(str(x) for x in a)
    print(s, flush=True)
    LOG.append(s)

class Progress:
    """מדפיס התקדמות כל 10%."""
    def __init__(self, name, total):
        self.name, self.total, self.done, self.next, self.t0 = name, max(1, total), 0, 0.1, time.time()
    def step(self, k=1):
        self.done += k
        frac = self.done / self.total
        if frac >= self.next or self.done == self.total:
            el = time.time() - self.t0
            eta = el / frac * (1 - frac) if frac > 0 else 0
            log(f'  {self.name}: {frac:.0%} ({self.done}/{self.total}), עוד כ-{eta / 60:.0f} דקות')
            while self.next <= frac:
                self.next += 0.1

# %%
TOKEN = None
try:
    from kaggle_secrets import UserSecretsClient
    TOKEN = UserSecretsClient().get_secret('REPORTS_TOKEN')
    log('REPORTS_TOKEN: found')
except Exception:
    log('REPORTS_TOKEN: not available (results stay in /kaggle/working)')
REPO = f'https://x-access-token:{TOKEN}@github.com/leveitavotam/shomer-einayim-reports.git' if TOKEN else None

def git(args, cwd=None):
    r = subprocess.run(['git'] + args, cwd=cwd, capture_output=True, text=True)
    if r.returncode and TOKEN:
        print('git failed:', args[:2], r.stderr.replace(TOKEN, '***')[:300])
    return r.returncode == 0

# מטמון מסבב קודם (רק רשימות וציונים, בלי תמונות)
cache = {'commons': {}, 'bench_titles': [], 'coco_teacher': {}}
if REPO and git(['clone', '-q', '--depth', '1', '-b', 'train-cache', REPO, CACHE]):
    for k in cache:
        p = os.path.join(CACHE, k + '.json')
        if os.path.exists(p):
            cache[k] = json.load(open(p))
    shutil.rmtree(os.path.join(CACHE, '.git'), ignore_errors=True)
os.makedirs(CACHE, exist_ok=True)
log('cache:', {k: len(v) for k, v in cache.items()})

import torch
DEV = 'cuda' if torch.cuda.is_available() else 'cpu'
log('device:', DEV, torch.cuda.get_device_name(0) if DEV == 'cuda' else '')

# %% [markdown]
# ## 1. COCO 2017 (בלי תמונות שבהן כל האנשים זעירים)

# %%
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
captions = json.load(open(os.path.join(ann_dir, 'captions_train2017.json')))
imgs = {im['id']: im for im in captions['images']}
biggest = {}  # image_id -> (שטח יחסי, צד יחסי) של האדם הגדול ביותר
for a in person['annotations']:
    im = imgs.get(a['image_id'])
    if not im:
        continue
    x, y, w, h = a['bbox']
    area = w * h / (im['width'] * im['height'])
    side = max(h / im['height'], w / im['width'])
    b = biggest.get(a['image_id'], (0, 0))
    biggest[a['image_id']] = (max(b[0], area), max(b[1], side))
big = [i for i, (ar, sd) in biggest.items() if ar >= CFG['min_person_area'] and sd >= CFG['min_person_side']]
tiny = len(biggest) - len(big)
neg_ids = [i for i in imgs if i not in biggest]
random.shuffle(big); random.shuffle(neg_ids)
coco = ([{'path': os.path.join(img_dir, imgs[i]['file_name']), 'label': 1.0, 'src': 'coco', 'id': i} for i in big[:CFG['n_coco_pos']]] +
        [{'path': os.path.join(img_dir, imgs[i]['file_name']), 'label': 0.0, 'src': 'coco', 'id': i} for i in neg_ids[:CFG['n_coco_neg']]])
del person, captions
log(f'COCO: {len(big)} with a visible person, {tiny} with tiny people only (skipped), {len(neg_ids)} without; using {len(coco)}')

# %% [markdown]
# ## 2. ויקישיתוף (בלי שאילתות/קבצים של סט ההשוואה)

# %%
import requests
from concurrent.futures import ThreadPoolExecutor
UA = 'ShomerEinayimTraining/0.2 (https://github.com/leveitavotam/shomer-einayim-plus)'

# השאילתות של סט ההשוואה (tools/clip-eval/build-set.mjs) – רק כדי להוציא את הקבצים שלהן
BENCH_Q = ['human anatomy diagram', 'human body illustration', 'person line drawing', 'people clipart', 'person silhouette',
           'pictogram person', 'cartoon person', 'fashion illustration', 'portrait drawing', 'people infographic',
           'company logo svg', 'icon set', 'food packaging', 'kitchen utensil', 'world map', 'bar chart',
           'landscape painting', 'electronic device product', 'flag', 'building architecture drawing']
TRAIN_Q = [
    # עם דמויות (בכל סגנון)
    'medical illustration body', 'muscle anatomy drawing', 'skeleton human drawing', 'stick figure', 'figure drawing sketch',
    'comic strip characters', 'animated character', 'vector people', 'avatar icon person', 'user icon',
    'restroom sign', 'pedestrian sign', 'safety sign person', 'woodcut people', 'engraving portrait',
    'watercolor portrait', 'oil painting people', 'renaissance painting', 'children book illustration', 'manga drawing',
    'mannequin', 'statue sculpture person', 'shadow silhouette people', 'crowd illustration', 'sports pictogram',
    'hand drawing', 'face sketch', 'caricature', 'pixel art character', 'chibi', 'flat design people', 'isometric people',
    'people icons', 'worker illustration', 'doctor cartoon', 'family drawing', 'dancer drawing', 'athlete silhouette',
    'military uniform illustration', 'historical costume drawing', 'medieval manuscript figures', 'ancient fresco',
    'mosaic people', 'puppet', 'doll', 'emoji person', 'sign language illustration', 'exercise diagram', 'yoga pose drawing',
    'first aid illustration', 'ergonomics diagram', 'clothing pattern sewing', 'hairstyle illustration', 'eye drawing',
    # בלי דמויות
    'product photo white background', 'cosmetics bottle', 'flour package', 'grocery product', 'shoe product photo',
    'furniture photo', 'car side view', 'house exterior', 'mountain landscape photo', 'flower macro',
    'cat photo', 'bird photo', 'food dish photo', 'fruit vegetables', 'abstract pattern',
    'texture background', 'diagram flowchart', 'line chart', 'city map', 'floor plan',
    'circuit board', 'tools hardware', 'kitchen appliance', 'logo emblem', 'coat of arms',
    'arrow icon', 'weather icon', 'emoji object', 'mathematics diagram', 'chemistry structure',
    'baked goods', 'spice jar', 'cleaning product', 'toy car', 'book cover typography', 'banner text',
    'button icon', 'ornament decoration', 'tile pattern', 'stained glass geometric', 'calligraphy', 'hebrew text',
    'clock', 'jewelry', 'bag product', 'bottle drink', 'packaging box', 'cutlery', 'sofa', 'lamp',
    'tree illustration', 'animal cartoon', 'dog drawing', 'insect illustration', 'fish drawing', 'vehicle icon',
    'house icon', 'building icon', 'infographic chart', 'pie chart', 'technical drawing machine', 'botanical illustration',
]
assert not set(TRAIN_Q) & set(BENCH_Q)
VAL_Q = set(TRAIN_Q[::CFG['val_query_every']])

def commons_search(q, n):
    u = 'https://commons.wikimedia.org/w/api.php'
    out, cont = [], {}
    while len(out) < n:
        params = dict(action='query', format='json', generator='search', gsrnamespace='6',
                      gsrsearch=f'{q} filetype:bitmap|drawing', gsrlimit=str(min(50, n - len(out))),
                      prop='imageinfo', iiprop='url|mime', iiurlwidth='384', **cont)
        for attempt in range(5):
            try:
                r = requests.get(u, params=params, headers={'user-agent': UA}, timeout=30)
            except Exception:
                time.sleep(2); continue
            if r.status_code in (429, 503):
                time.sleep(3 + attempt * 3); continue
            break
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

bench_titles = set(cache['bench_titles'])
if not bench_titles:
    for q in BENCH_Q:
        for t, _ in commons_search(q, 60):
            bench_titles.add(t)
log('bench titles excluded:', len(bench_titles))

# רשימת הקבצים: מהמטמון לשאילתות שכבר חופשו, וחיפוש רק לשאילתות חדשות
cached_q = {x['query'] for x in cache['commons'].values()}
pr = Progress('חיפוש בוויקישיתוף', len([q for q in TRAIN_Q if q not in cached_q]))
for q in TRAIN_Q:
    if q in cached_q:
        continue
    for t, url in commons_search(q, CFG['commons_per_query']):
        if t not in bench_titles and url not in cache['commons']:
            cache['commons'][url] = {'title': t, 'query': q}
    pr.step()
commons = [{'url': u, 'query': x['query'], 'src': 'commons', 'teacher': x.get('teacher')}
           for u, x in cache['commons'].items() if x['query'] in TRAIN_Q and x['title'] not in bench_titles]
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

def download_all(items, folder, name):
    os.makedirs(folder, exist_ok=True)
    pr = Progress(name, len(items))
    def one(it):
        r = download(it, folder)
        pr.step()
        return r
    with ThreadPoolExecutor(4) as ex:
        return [x for x in ex.map(one, items) if x]

commons = download_all(commons, os.path.join(TEMP, 'commons'), 'הורדה מוויקישיתוף')
log('commons downloaded:', len(commons))

# %% [markdown]
# ## 3. שליליים קשים מהבודק האוטומטי

# %%
hard = []
if REPO:
    rdir = os.path.join(TEMP, 'site-results')
    if git(['clone', '-q', '--depth', '1', '-b', 'results', REPO, rdir]) and os.path.exists(os.path.join(rdir, 'report.json')):
        rep = json.load(open(os.path.join(rdir, 'report.json')))
        for s in rep['sites']:
            for e in s.get('log', []):
                sec = e.get('second') or {}
                if e.get('url', '').startswith('http') and not e.get('ok') and sec.get('person', 1) < 0.05:
                    hard.append({'url': e['url'], 'page': e.get('page'), 'src': 'hardneg'})
        hard = download_all(hard, os.path.join(TEMP, 'hard'), 'הורדת שליליים קשים')
    shutil.rmtree(rdir, ignore_errors=True)
log('hard negatives:', len(hard))

# %% [markdown]
# ## 4. המורה (CLIP ViT-L/14) – רק למה שאין לו ציון במטמון

# %%
from PIL import Image, ImageFile, ImageFilter, ImageOps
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

for x in coco:
    if x['label'] == 0 and str(x['id']) in cache['coco_teacher']:
        x['teacher'] = cache['coco_teacher'][str(x['id'])]
need = [x for x in commons + hard + [c for c in coco if c['label'] == 0] if x.get('teacher') is None]
log('teacher needed for', len(need), 'images')

if need:
    teacher = CLIPModel.from_pretrained(CFG['teacher'], torch_dtype=torch.float16).to(DEV).eval()
    tproc = CLIPProcessor.from_pretrained(CFG['teacher'])
    TXT = tproc(text=POS + NEG, return_tensors='pt', padding=True).to(DEV)
    pr = Progress('המורה', len(need))
    bs = 64
    for i in range(0, len(need), bs):
        ims, ok = [], []
        for it in need[i:i + bs]:
            try:
                ims.append(load_rgb(it['path'])); ok.append(it)
            except Exception:
                it['teacher'] = None
        if ims:
            with torch.no_grad():
                px = tproc(images=ims, return_tensors='pt')['pixel_values'].to(DEV, torch.float16)
                o = teacher(input_ids=TXT['input_ids'], attention_mask=TXT['attention_mask'], pixel_values=px)
                p = o.logits_per_image.float().softmax(-1)[:, :len(POS)].sum(-1).cpu().tolist()
            for it, s in zip(ok, p):
                it['teacher'] = s
        pr.step(len(need[i:i + bs]))
    del teacher
    torch.cuda.empty_cache()

# שמירת המטמון (רשימות וציונים בלבד)
for x in commons:
    if x.get('teacher') is not None:
        cache['commons'][x['url']]['teacher'] = x['teacher']
for x in coco:
    if x['label'] == 0 and x.get('teacher') is not None:
        cache['coco_teacher'][str(x['id'])] = x['teacher']
cache['bench_titles'] = sorted(bench_titles)
for k, v in cache.items():
    json.dump(v, open(os.path.join(CACHE, k + '.json'), 'w'))
if REPO:
    ok = (git(['init', '-q'], CACHE) and git(['checkout', '-q', '-b', 'train-cache'], CACHE) and git(['add', '-A'], CACHE) and
          git(['-c', 'user.name=kaggle', '-c', 'user.email=kaggle@users.noreply.github.com', 'commit', '-q', '-m', 'train cache'], CACHE) and
          git(['push', '-q', '-f', REPO, 'train-cache'], CACHE))
    log('cache pushed to private repo (branch train-cache)' if ok else 'cache push failed')
    shutil.rmtree(os.path.join(CACHE, '.git'), ignore_errors=True)

# %% [markdown]
# ## 5. בניית סט האימון והאימות

# %%
commons = [x for x in commons if x.get('teacher') is not None]
hard = [x for x in hard if x.get('teacher') is not None]

data = []
dropped_coco = 0
for x in coco:
    if x['label'] == 1:
        data.append({**x, 'target': 1.0})
    elif x.get('teacher') is not None and x['teacher'] > 0.5:
        dropped_coco += 1          # "בלי אנשים" אבל יש פוסטר/פסל/ציור של אדם
    else:
        data.append({**x, 'target': 0.0})
for x in commons:
    p = x['teacher']
    if p >= 0.7:
        data.append({**x, 'label': 1.0, 'target': 1.0})
    elif p <= 0.15:
        data.append({**x, 'label': 0.0, 'target': 0.0})
    else:
        # לא בטוח: לומדים עם הציון של המורה (תווית רכה), לא נכנס למדדים
        data.append({**x, 'label': None, 'target': p})
for x in hard:
    if x['teacher'] <= 0.1:
        data.append({**x, 'label': 0.0, 'target': 0.0})
random.shuffle(data)
log('dropped suspicious COCO negatives:', dropped_coco)

def is_val(x, i):
    if x['src'] == 'commons':
        return x['query'] in VAL_Q          # שאילתות שהמודל לא ראה בכלל
    return i % 10 == 0
val = [x for i, x in enumerate(data) if is_val(x, i) and x['label'] is not None]
train = [x for i, x in enumerate(data) if not is_val(x, i)]
by = {}
for x in train:
    k = f"{x['src']}:{'soft' if x['label'] is None else int(x['label'])}"
    by[k] = by.get(k, 0) + 1
log('train:', by)
log('val:', {s: sum(1 for x in val if x['src'] == s) for s in ('coco', 'commons', 'hardneg')}, '(commons val = held-out queries)')

# %% [markdown]
# ## 6. אימון התלמיד

# %%
import timm
import torch.nn as nn
from torch.utils.data import Dataset, DataLoader
import torchvision.transforms as Tv

MEAN, STD = (0.485, 0.456, 0.406), (0.229, 0.224, 0.225)

def stylize(im):
    """צילום ← "ציור": קווי מתאר / צבעים שטוחים / צללית כהה / שחור-לבן חד."""
    im = im.copy(); im.thumbnail((CFG['img'] * 3 // 2, CFG['img'] * 3 // 2))   # קטן יותר = מהיר יותר
    k = random.randrange(4)
    if k == 0:
        g = ImageOps.grayscale(im).filter(ImageFilter.FIND_EDGES)
        return ImageOps.invert(ImageOps.autocontrast(g)).convert('RGB')
    if k == 1:
        return ImageOps.posterize(im.filter(ImageFilter.SMOOTH_MORE), random.choice([2, 3]))
    if k == 2:
        g = ImageOps.grayscale(im)
        t = random.randint(90, 160)
        return g.point(lambda v: 0 if v < t else 255).convert('RGB')
    return ImageOps.grayscale(im).filter(ImageFilter.CONTOUR).convert('RGB')

class DS(Dataset):
    def __init__(self, items, train):
        self.items, self.train = items, train
        self.tf = Tv.Compose([
            Tv.RandomResizedCrop(CFG['img'], scale=(0.75, 1.0), ratio=(0.6, 1.6)),
            Tv.RandomHorizontalFlip(),
            Tv.RandomApply([Tv.ColorJitter(0.3, 0.3, 0.3, 0.05)], p=0.6),
            Tv.RandomGrayscale(p=0.15),
            Tv.ToTensor(), Tv.Normalize(MEAN, STD)]) if train else \
            Tv.Compose([Tv.Resize((CFG['img'], CFG['img'])), Tv.ToTensor(), Tv.Normalize(MEAN, STD)])
    def __len__(self): return len(self.items)
    def __getitem__(self, i):
        it = self.items[i]
        try:
            im = load_rgb(it['path'])
            if self.train and it['src'] == 'coco' and random.random() < CFG['style_p']:
                im = stylize(im)
        except Exception:
            im = Image.new('RGB', (CFG['img'], CFG['img']), (255, 255, 255))
        return self.tf(im), torch.tensor(it['target'], dtype=torch.float32)

dl_tr = DataLoader(DS(train, True), batch_size=CFG['batch'], shuffle=True, num_workers=4, drop_last=True, pin_memory=True)
dl_va = DataLoader(DS(val, False), batch_size=CFG['batch'], shuffle=False, num_workers=4)

model = timm.create_model(CFG['backbone'], pretrained=True, num_classes=1).to(DEV)
opt = torch.optim.AdamW(model.parameters(), lr=CFG['lr'], weight_decay=0.02)
steps = CFG['epochs'] * len(dl_tr)
sched = torch.optim.lr_scheduler.OneCycleLR(opt, max_lr=CFG['lr'], total_steps=steps, pct_start=0.1)
lossf = nn.BCEWithLogitsLoss(pos_weight=torch.tensor(CFG['pos_weight'], device=DEV))
scaler = torch.amp.GradScaler('cuda', enabled=DEV == 'cuda')

def evaluate():
    model.eval()
    ps = []
    with torch.no_grad():
        for x, _ in dl_va:
            with torch.autocast(DEV, enabled=DEV == 'cuda'):
                ps += torch.sigmoid(model(x.to(DEV)).squeeze(1)).float().cpu().tolist()
    model.train()
    for it, p in zip(val, ps):
        it['pred'] = p

def report(target, quiet=False):
    """סף שתופס target מכל החיוביים באימות; ולכל מקור: תפיסה וחסימות שגויות."""
    pos = sorted(it['pred'] for it in val if it['label'] == 1)
    thr = pos[min(len(pos) - 1, int((1 - target) * len(pos)))] if pos else 0.5
    row = {'thr': thr}
    for src in ('coco', 'commons', 'hardneg'):
        v = [it for it in val if it['src'] == src]
        P = [it for it in v if it['label'] == 1]; N = [it for it in v if it['label'] == 0]
        row[src] = {'recall': sum(it['pred'] >= thr for it in P) / len(P) if P else None,
                    'false_block': sum(it['pred'] >= thr for it in N) / len(N) if N else None,
                    'n_pos': len(P), 'n_neg': len(N)}
    return row

best = None
for ep in range(CFG['epochs']):
    t0, tot, n = time.time(), 0.0, 0
    pr = Progress(f'epoch {ep + 1}/{CFG["epochs"]}', len(dl_tr))
    for x, y in dl_tr:
        x, y = x.to(DEV, non_blocking=True), y.to(DEV, non_blocking=True)
        with torch.autocast(DEV, enabled=DEV == 'cuda'):
            loss = lossf(model(x).squeeze(1), y)
        opt.zero_grad(set_to_none=True)
        scaler.scale(loss).backward()
        scaler.step(opt); scaler.update(); sched.step()
        tot += loss.item() * len(y); n += len(y)
        pr.step()
    evaluate()
    r95, r99 = report(0.95), report(0.99)
    fb = lambda r, s: '–' if r[s]['false_block'] is None else f"{r[s]['false_block']:.0%}"
    log(f'epoch {ep + 1}: loss {tot / n:.4f} | false-block @95%: coco {fb(r95, "coco")}, commons {fb(r95, "commons")} '
        f'| @99%: coco {fb(r99, "coco")}, commons {fb(r99, "commons")} ({time.time() - t0:.0f}s)')
    # שומרים את האפוק הטוב ביותר לפי חסימות שגויות ב-99% (ממוצע של צילומים ואיורים)
    score = sum(r99[s]['false_block'] or 0 for s in ('coco', 'commons')) / 2
    if best is None or score < best[0]:
        best = (score, ep + 1, {k: v.detach().clone() for k, v in model.state_dict().items()})
log(f'best epoch: {best[1]} (mean false-block @99% {best[0]:.1%})')
model.load_state_dict(best[2])

# %% [markdown]
# ## 7. מדדים סופיים

# %%
evaluate()
metrics = {'cfg': CFG, 'train_counts': by, 'n_val': len(val), 'best_epoch': best[1]}
for target in (0.95, 0.98, 0.99, 1.0):
    row = report(target)
    metrics[f'at_recall_{int(target * 100)}'] = row
    log(f'target {target:.0%}: thr {row["thr"]:.3f}', json.dumps({k: v for k, v in row.items() if k != 'thr'}))
metrics['threshold'] = metrics['at_recall_99']['thr']

# %% [markdown]
# ## 8. ייצוא ONNX (קלט: RGB 0..1 בגודל 288×288, פלט: הסתברות "יש אדם")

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
onnx_path = os.path.join(OUT, f'person_any_{V}.onnx')
kw = dict(input_names=['image'], output_names=['p_person'], dynamic_axes={'image': {0: 'n'}, 'p_person': {0: 'n'}}, opset_version=17)
try:
    torch.onnx.export(exp, dummy, onnx_path, dynamo=False, **kw)
except TypeError:
    torch.onnx.export(exp, dummy, onnx_path, **kw)
torch.save(model.state_dict(), os.path.join(OUT, f'person_any_{V}.pt'))
metrics['onnx_mb'] = round(os.path.getsize(onnx_path) / 1e6, 2)
json.dump(metrics, open(os.path.join(OUT, 'metrics.json'), 'w'), indent=1)
open(os.path.join(OUT, 'log.txt'), 'w').write('\n'.join(LOG))
log('saved:', os.listdir(OUT), 'onnx MB:', metrics['onnx_mb'])

# %% [markdown]
# ## 9. שמירה במאגר הפרטי (ענף model-v1) ומחיקת התמונות

# %%
if REPO:
    ok = (git(['init', '-q'], OUT) and git(['checkout', '-q', '-b', f'model-{V}'], OUT) and git(['add', '-A'], OUT) and
          git(['-c', 'user.name=kaggle', '-c', 'user.email=kaggle@users.noreply.github.com', 'commit', '-q', '-m', f'model {V}'], OUT) and
          git(['push', '-q', '-f', REPO, f'model-{V}'], OUT))
    print(f'pushed to private repo, branch model-{V}' if ok else 'push failed')
    shutil.rmtree(os.path.join(OUT, '.git'), ignore_errors=True)
shutil.rmtree(TEMP, ignore_errors=True)
print('temporary images deleted')
