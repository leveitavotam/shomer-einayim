"""
השוואת מודלים לזיהוי דמויות אדם (שומר עיניים).

מריץ כמה מודלים על אותן תמונות ומודד:
  * כמה תמונות עם אנשים כל מודל מפספס (הכי חשוב)
  * כמה תמונות בלי אנשים הוא חוסם בטעות
  * זמן לתמונה, גודל המודל

שני סטים:
  commons – איורים/ציורים/צלליות של אנשים מול אייקונים/לוגואים/מפות (tools/clip-eval/build-set.mjs).
            תווית = לפי שאילתת החיפוש (רועשת חלקית).
  sites   – תמונות אמיתיות מהאתרים, מתוך report.json של בודק האתרים.
            תווית = "חוות דעת שנייה" (DETR): ≥0.5 אדם, <0.1 לא אדם, ביניהם – לא נכלל.
            הערה: DETR הוא "המורה", ולכן מודלים ממשפחת DETR (RT-DETR) עלולים להיראות טוב יותר מכפי שהם.

לא נשמרת אף תמונה: הכול בזיכרון. הפלט: bench.json + bench-summary.md (מספרים וכתובות בלבד).
רץ ב-CI (אינטרנט + חבילות פייתון). כל מודל עטוף ב-try – כשל של מודל אחד לא עוצר את השאר.
"""
import argparse, gc, io, json, math, os, sys, time, traceback
from concurrent.futures import ThreadPoolExecutor

import numpy as np
import requests
from PIL import Image

UA = 'ShomerEinayimBench/0.1 (https://github.com/leveitavotam/shomer-einayim-plus)'

# ------------------------------------------------------------------ חלוקה לאזורים (זהה ל-extension/lib/policy.js)
TILE_THRESHOLD = 64
MAX_TILES = 8


def tiles_for(w, h, display=0):
    tiles = [(0, 0, w, h)]
    long_side, short_side = max(w, h), min(w, h)
    eff = min(long_side, display) if display > 0 else long_side
    if eff <= TILE_THRESHOLD or short_side < 16:
        return tiles
    overlap = 0.2
    aspect = long_side / short_side
    if aspect >= 2:
        n = min(MAX_TILES, math.ceil((aspect - overlap) / (1 - overlap)))
        cols, rows = (n, 1) if w >= h else (1, n)
    else:
        n = 3 if eff > 1600 else 2
        cols = rows = n
    tw = w / (cols - (cols - 1) * overlap)
    th = h / (rows - (rows - 1) * overlap)
    for r in range(rows):
        for c in range(cols):
            tiles.append((round(c * tw * (1 - overlap)), round(r * th * (1 - overlap)),
                          round(min(tw, w)), round(min(th, h))))
    return tiles


def crops(img, display):
    w, h = img.size
    out = []
    for (x, y, tw, th) in tiles_for(w, h, display):
        out.append(img.crop((x, y, min(w, x + tw), min(h, y + th))))
    return out


# ------------------------------------------------------------------ טעינת סטים
def load_items(commons_dir, sites_dir, max_items):
    items = []
    if commons_dir and os.path.exists(os.path.join(commons_dir, 'set.json')):
        for s in json.load(open(os.path.join(commons_dir, 'set.json'))):
            items.append({'set': 'commons', 'label': 1 if s['group'] == 'pos' else 0, 'query': s['query'],
                          'url': s['url'], 'display': 240})
    if sites_dir and os.path.exists(os.path.join(sites_dir, 'report.json')):
        rep = json.load(open(os.path.join(sites_dir, 'report.json')))
        seen = set()
        for site in rep['sites']:
            for e in site.get('log', []):
                u = e.get('url', '')
                sec = e.get('second') or {}
                if not u.startswith('http') or u in seen or 'person' not in sec:
                    continue
                seen.add(u)
                p = sec['person']
                label = 1 if p >= 0.5 else (0 if p < 0.1 else None)
                if label is None:
                    continue
                items.append({'set': 'sites', 'label': label, 'query': site['host'], 'url': u,
                              'page': e.get('page'), 'display': e.get('displayPx') or 0})
    return items[:max_items] if max_items else items


def fetch(item):
    try:
        headers = {'user-agent': UA}
        if item.get('page'):
            headers['referer'] = item['page']
        for attempt in range(5):                       # ויקישיתוף מגביל קצב (429) – מנסים שוב בהמתנה גדלה
            r = requests.get(item['url'], headers=headers, timeout=20)
            if r.status_code not in (429, 503):
                break
            time.sleep(2 + attempt * 3)
        r.raise_for_status()
        img = Image.open(io.BytesIO(r.content))
        img.load()
        if img.mode in ('RGBA', 'LA', 'P'):
            img = img.convert('RGBA')
            bg = Image.new('RGBA', img.size, (255, 255, 255, 255))   # כמו בתוסף: רקע לבן
            img = Image.alpha_composite(bg, img)
        item['img'] = img.convert('RGB')
    except Exception as e:  # noqa
        item['err'] = str(e)[:80]
    return item


# ------------------------------------------------------------------ מועמדים
# כל מועמד: name, license, size_mb, score(img, display) -> {'person': float, ...}

def mp_candidates(models_dir):
    import mediapipe as mp
    from mediapipe.tasks import python as mpt
    from mediapipe.tasks.python import vision

    def obj(path):
        return vision.ObjectDetector.create_from_options(vision.ObjectDetectorOptions(
            base_options=mpt.BaseOptions(model_asset_path=path), running_mode=vision.RunningMode.IMAGE,
            score_threshold=0.05, max_results=25, category_allowlist=['person']))
    face = vision.FaceDetector.create_from_options(vision.FaceDetectorOptions(
        base_options=mpt.BaseOptions(model_asset_path=os.path.join(models_dir, 'face_detector.tflite')),
        running_mode=vision.RunningMode.IMAGE, min_detection_confidence=0.05))

    def to_mp(im):
        return mp.Image(image_format=mp.ImageFormat.SRGB, data=np.ascontiguousarray(np.asarray(im)))

    def make(det):
        def score(img, display):
            p = f = 0.0
            for c in crops(img, display):
                m = to_mp(c)
                for d in det.detect(m).detections:
                    for cat in d.categories:
                        p = max(p, cat.score)
                for d in face.detect(m).detections:
                    f = max(f, d.categories[0].score if d.categories else 0)
            return {'person': p, 'face': f}
        return score

    out = [('current (Lite0+face, tiles)', 'Apache-2.0', 13.2 + 0.2, make(obj(os.path.join(models_dir, 'object_detector.tflite'))))]
    lite2 = os.path.join(models_dir, 'lite2.tflite')
    if os.path.exists(lite2):
        out.append(('Lite2+face, tiles', 'Apache-2.0', os.path.getsize(lite2) / 1e6 + 0.2, make(obj(lite2))))
    return out


def yolo_candidates():
    from ultralytics import YOLO
    out = []
    for name in ['yolo11n.pt', 'yolo11s.pt']:
        m = YOLO(name)

        def score(img, display, m=m, tiles=False):
            p = 0.0
            for c in (crops(img, display) if tiles else [img]):
                r = m.predict(c, imgsz=640, conf=0.01, classes=[0], verbose=False)[0]
                if len(r.boxes):
                    p = max(p, float(r.boxes.conf.max()))
            return {'person': p}
        size = os.path.getsize(name) / 1e6 if os.path.exists(name) else 0
        out.append((name.replace('.pt', ''), 'AGPL-3.0', size, score))
        if name == 'yolo11n.pt':
            out.append(('yolo11n, tiles', 'AGPL-3.0', size, lambda img, d, s=score: s(img, d, tiles=True)))
    return out


def yolox_candidates(models_dir):
    import onnxruntime as ort
    out = []
    for name, size in [('yolox_nano', 416), ('yolox_tiny', 416), ('yolox_s', 640)]:
        path = os.path.join(models_dir, name + '.onnx')
        if not os.path.exists(path):
            continue
        sess = ort.InferenceSession(path, providers=['CPUExecutionProvider'])
        inp = sess.get_inputs()[0].name

        def run(im, sess=sess, inp=inp, size=size):
            w, h = im.size
            r = min(size / w, size / h)
            nw, nh = max(1, int(w * r)), max(1, int(h * r))
            pad = np.full((size, size, 3), 114, dtype=np.uint8)
            pad[:nh, :nw] = np.asarray(im.resize((nw, nh), Image.BILINEAR))
            x = pad[:, :, ::-1].transpose(2, 0, 1)[None].astype(np.float32)   # BGR, 0..255
            o = sess.run(None, {inp: x})[0][0]                                    # [N, 85]
            return float((o[:, 4] * o[:, 5]).max())                               # obj * person

        def score(img, display, run=run, tiles=False):
            return {'person': max(run(c) for c in (crops(img, display) if tiles else [img]))}
        out.append((name, 'Apache-2.0', os.path.getsize(path) / 1e6, score))
        if name == 'yolox_tiny':
            out.append(('yolox_tiny, tiles', 'Apache-2.0', os.path.getsize(path) / 1e6, lambda img, d, s=score: s(img, d, tiles=True)))
    return out


def rtdetr_candidates():
    import torch
    from transformers import RTDetrForObjectDetection, RTDetrImageProcessor
    out = []
    for mid in ['PekingU/rtdetr_r18vd']:
        proc = RTDetrImageProcessor.from_pretrained(mid)
        model = RTDetrForObjectDetection.from_pretrained(mid).eval()
        pidx = [i for i, l in model.config.id2label.items() if l == 'person'][0]
        n_params = sum(p.numel() for p in model.parameters())

        def score(img, display, proc=proc, model=model, pidx=pidx):
            with torch.no_grad():
                o = model(**proc(images=img, return_tensors='pt'))
            return {'person': float(o.logits.sigmoid()[0, :, pidx].max())}
        out.append((mid.split('/')[-1], 'Apache-2.0', n_params * 4 / 1e6, score))
    return out


def ours_candidates(models_dir):
    """המודל שלנו (training/), אם קיים: models/ours.onnx – קלט RGB 0..1, פלט הסתברות "יש אדם"."""
    import onnxruntime as ort
    path = os.path.join(models_dir, 'ours.onnx')
    if not os.path.exists(path):
        return []
    sess = ort.InferenceSession(path, providers=['CPUExecutionProvider'])
    inp = sess.get_inputs()[0]
    size = inp.shape[2] if isinstance(inp.shape[2], int) else 224

    def run(im):
        x = np.asarray(im.resize((size, size), Image.BILINEAR), dtype=np.float32).transpose(2, 0, 1)[None] / 255.0
        return float(sess.run(None, {inp.name: x})[0].reshape(-1)[0])

    def score(img, display, tiles=True):
        return {'person': max(run(c) for c in (crops(img, display) if tiles else [img]))}
    mb = os.path.getsize(path) / 1e6
    return [('ours (whole)', 'MIT', mb, lambda img, d: score(img, d, tiles=False)),
            ('ours, tiles', 'MIT', mb, score)]


def tinyclip_onnx_candidates(models_dir):
    """TinyCLIP כפי שייכנס לתוסף (tools/tinyclip/export.py): ONNX עם המשפטים בפנים, float32 ו-int8.
    עיבוד מקדים כמו שייעשה ב-JS: הקטנה לפי הצד הקצר (bilinear) ← חיתוך מרכזי ← 0..1."""
    import glob
    import onnxruntime as ort
    out = []
    for path in sorted(glob.glob(os.path.join(models_dir, 'tinyclip*_*.onnx'))):
        base = os.path.basename(path)[:-5]                    # tinyclip8m_int8
        sess = ort.InferenceSession(path, providers=['CPUExecutionProvider'])
        size = sess.get_inputs()[0].shape[2]
        size = size if isinstance(size, int) else 224

        def score(img, display, sess=sess, size=size):
            w, h = img.size
            k = size / min(w, h)
            im = img.resize((max(size, round(w * k)), max(size, round(h * k))), Image.BILINEAR)
            l, t = (im.width - size) // 2, (im.height - size) // 2
            x = np.asarray(im.crop((l, t, l + size, t + size)), dtype=np.float32).transpose(2, 0, 1)[None] / 255.0
            return {'person': float(sess.run(None, {'image': x})[0].reshape(-1)[0])}
        out.append(('onnx ' + base, 'MIT', os.path.getsize(path) / 1e6, score))
    return out


POS = ['a photo of a person', 'a drawing of a person', 'an illustration of the human body', 'an anatomy diagram of a human',
       'a silhouette of a person', 'a cartoon character', 'a pictogram of a person', 'a woman', 'a man', 'a group of people', 'a face']
NEG = ['a logo', 'an icon', 'a product package', 'food', 'a kitchen utensil', 'a map', 'a chart', 'text', 'a landscape',
       'an animal', 'a building', 'a flag', 'an electronic device', 'an abstract pattern', 'an object']


def clip_candidates():
    import torch
    from transformers import CLIPModel, CLIPProcessor
    out = []
    # TinyCLIP (מיקרוסופט, MIT): גרסאות קטנות של CLIP – מועמדות לאיורים בתוך התוסף
    for mid in ['openai/clip-vit-base-patch32', 'openai/clip-vit-base-patch16',
                'wkcn/TinyCLIP-ViT-8M-16-Text-3M-YFCC15M', 'wkcn/TinyCLIP-ViT-39M-16-Text-19M-YFCC15M',
                'wkcn/TinyCLIP-ViT-40M-32-Text-19M-LAION400M', 'wkcn/TinyCLIP-ViT-61M-32-Text-29M-LAION400M']:
        try:
            model = CLIPModel.from_pretrained(mid).eval()
            proc = CLIPProcessor.from_pretrained(mid)
        except Exception as e:  # noqa
            print(json.dumps({'load_failed': mid, 'err': repr(e)[:150]}), flush=True)
            continue
        vis_params = sum(p.numel() for p in model.vision_model.parameters()) + sum(p.numel() for p in model.visual_projection.parameters())

        def score(img, display, model=model, proc=proc):
            # מעבר מלא (טקסט + תמונה): עמיד לשינויים ב-API של get_*_features בין גרסאות transformers
            with torch.no_grad():
                o = model(**proc(text=POS + NEG, images=img, return_tensors='pt', padding=True))
                probs = o.logits_per_image.softmax(-1)[0]
            return {'person': float(probs[:len(POS)].sum())}
        label = ('TinyCLIP ' + mid.split('TinyCLIP-')[1].split('-Text')[0]) if 'TinyCLIP' in mid else 'CLIP ' + mid.split('-')[-1]
        out.append((label, 'MIT', vis_params * 4 / 1e6, score))
    return out


# ------------------------------------------------------------------ מדדים
def thresh_for_recall(pos_scores, target):
    """הסף הגבוה ביותר שעדיין נותן recall ≥ target"""
    s = sorted(pos_scores, reverse=True)
    if not s:
        return None
    k = max(1, math.ceil(target * len(s)))
    return s[k - 1]


def metrics(rows, key):
    out = {}
    for setname in ['commons', 'sites']:
        rs = [r for r in rows if r['set'] == setname and key in r['scores']]
        pos = [r['scores'][key]['person'] for r in rs if r['label'] == 1]
        neg = [r['scores'][key]['person'] for r in rs if r['label'] == 0]
        if not pos or not neg:
            continue
        m = {'n_pos': len(pos), 'n_neg': len(neg)}
        for target in [0.95, 0.98, 1.0]:
            t = thresh_for_recall(pos, target)
            m[f'fp@{int(target * 100)}'] = sum(1 for v in neg if v >= t) / len(neg)
            m[f'thr@{int(target * 100)}'] = t
        # נקודת העבודה הנוכחית של התוסף (רק למועמד הנוכחי)
        if key.startswith('current'):
            blk = lambda r: r['scores'][key]['person'] >= 0.12 or r['scores'][key].get('face', 0) >= 0.3
            m['op_miss'] = sum(1 for r in rs if r['label'] == 1 and not blk(r)) / len(pos)
            m['op_fp'] = sum(1 for r in rs if r['label'] == 0 and blk(r)) / len(neg)
        out[setname] = m
    return out


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--commons', default='')
    ap.add_argument('--sites', default='')
    ap.add_argument('--models', default='extension/models')
    ap.add_argument('--out', default='bench-out')
    ap.add_argument('--max', type=int, default=0)
    ap.add_argument('--only', default='', help='רשימה מופרדת בפסיקים: ours,mediapipe,yolo,yolox,rtdetr,clip,tinyclip (ריק = הכול)')
    a = ap.parse_args()

    items = load_items(a.commons, a.sites, a.max)
    with ThreadPoolExecutor(3) as ex:
        items = list(ex.map(fetch, items))
    failed = sum(1 for i in items if 'err' in i)
    items = [i for i in items if 'img' in i]
    print(json.dumps({'failed': failed, 'images': len(items), 'commons': sum(i['set'] == 'commons' for i in items),
                      'sites': sum(i['set'] == 'sites' for i in items)}))

    only = [x.strip() for x in a.only.split(',') if x.strip()]
    loaders = [('ours', ours_candidates, (a.models,)), ('mediapipe', mp_candidates, (a.models,)), ('yolo', yolo_candidates, ()),
               ('yolox', yolox_candidates, (a.models,)), ('rtdetr', rtdetr_candidates, ()), ('clip', clip_candidates, ()),
               ('tinyclip', tinyclip_onnx_candidates, (a.models,))]
    for r in items:
        r['scores'] = {}
    # טוענים כל משפחת מודלים בנפרד, מריצים ומשחררים, כדי לא להחזיק את כולם בזיכרון יחד
    # (ריצה שבה כולם נטענו יחד הפילה את המכונה של GitHub).
    cands, errors, timing = [], {}, {}
    for key, loader, args in loaders:
        if only and key not in only:
            continue
        try:
            group = loader(*args)
        except Exception as e:  # noqa
            errors[loader.__name__] = repr(e)[:200]
            traceback.print_exc(limit=1)
            continue
        for name, lic, size, fn in group:
            t0 = time.time()
            n = 0
            for r in items:
                try:
                    r['scores'][name] = fn(r['img'], r['display'])
                    n += 1
                except Exception as e:  # noqa
                    errors.setdefault(name, repr(e)[:200])
            timing[name] = (time.time() - t0) * 1000 / max(1, n)
            print(json.dumps({'model': name, 'ms': round(timing[name])}), flush=True)
            cands.append((name, lic, size, None))
        del group
        gc.collect()

    # שילובים (התוסף + CLIP וכו') מחושבים בניתוח, מתוך הציונים שב-bench.json
    report = []
    for name, lic, size, fn in cands:
        report.append({'name': name, 'license': lic, 'size_mb': round(size, 1), 'ms': round(timing.get(name, 0)),
                       'metrics': metrics(items, name)})

    os.makedirs(a.out, exist_ok=True)
    rows = [{k: v for k, v in r.items() if k != 'img'} for r in items]
    json.dump({'candidates': report, 'errors': errors, 'rows': rows}, open(os.path.join(a.out, 'bench.json'), 'w'), indent=1)

    pct = lambda v: '–' if v is None else f'{round(v * 100)}%'
    L = ['# השוואת מודלים', '',
         f'- תמונות: {len(items)} (איורים מוויקישיתוף: {sum(i["set"] == "commons" for i in items)}, אתרים אמיתיים: {sum(i["set"] == "sites" for i in items)})',
         '- **איך לקרוא:** לכל מודל קובעים סף כך שיתפוס 95% / 98% / 100% מהתמונות עם אנשים, ובודקים כמה תמונות **בלי** אנשים נחסמות באותו סף. נמוך = טוב.',
         '- תוויות "אתרים" = DETR (חוות הדעת השנייה); תוויות "איורים" = לפי מילות החיפוש. שתיהן לא מושלמות.',
         '- זמן = CPU בשרת, פייתון. היחס בין המודלים חשוב יותר מהמספר עצמו.', '']
    for setname, title in [('sites', 'אתרים אמיתיים (צילומים)'), ('commons', 'איורים וציורים (ויקישיתוף)')]:
        L += [f'## {title}', '', '| מודל | רישיון | MB | מ"ש | חסימות שגויות כשתופסים 95% | ב-98% | ב-100% | נוכחי: פספוס / חסימה שגויה |',
              '|---|---|---|---|---|---|---|---|']
        for c in report:
            m = c['metrics'].get(setname)
            if not m:
                continue
            op = f"{pct(m.get('op_miss'))} / {pct(m.get('op_fp'))}" if 'op_miss' in m else ''
            L.append(f"| {c['name']} | {c['license']} | {c['size_mb']} | {c['ms']} | {pct(m['fp@95'])} | {pct(m['fp@98'])} | {pct(m['fp@100'])} | {op} |")
        n = next((c['metrics'][setname] for c in report if setname in c['metrics']), None)
        if n:
            L.append(f"\n(עם אנשים: {n['n_pos']}, בלי: {n['n_neg']})")
        L.append('')
    if errors:
        L += ['## שגיאות', ''] + [f'- {k}: `{v}`' for k, v in errors.items()]
    open(os.path.join(a.out, 'bench-summary.md'), 'w').write('\n'.join(L))
    # ביומן הציבורי: רק מספרים
    print(json.dumps({c['name']: {s: [round(m['fp@95'], 2), round(m['fp@98'], 2)] for s, m in c['metrics'].items()} for c in report}))


if __name__ == '__main__':
    main()
