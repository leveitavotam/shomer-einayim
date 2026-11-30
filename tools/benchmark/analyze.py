"""
ניתוח bench.json: שילובים של שני מודלים ("חסום אם A או B").
לכל זוג ולכל סט: מחפש את זוג הספים שנותן את מספר החסימות השגויות הקטן ביותר
כשתופסים לפחות 95% / 98% / 100% מהתמונות עם אנשים.
שימוש: python tools/benchmark/analyze.py bench.json [--sets=sites,commons]
"""
import json, sys, itertools
import numpy as np

path = sys.argv[1]
d = json.load(open(path))
rows = d['rows']
names = [c['name'] for c in d['candidates']]
# ציון אחד לכל מודל; למודל הנוכחי (שני גלאים) – גם וריאנט "פנים" כמודל נפרד
def score(r, n):
    s = r['scores'].get(n)
    if s is None:
        return None
    return s['person']

series = {n: n for n in names}
for n in names:
    if n.startswith('current') or n.startswith('Lite2'):
        series[n + ' [face]'] = (n, 'face')

def get(r, key):
    if isinstance(key, tuple):
        s = r['scores'].get(key[0])
        return None if s is None else s.get(key[1], 0.0)
    s = r['scores'].get(key)
    return None if s is None else s['person']

def best_or(rs, ka, kb, target):
    a = np.array([get(r, ka) for r in rs], dtype=float)
    b = np.array([get(r, kb) for r in rs], dtype=float) if kb else None
    y = np.array([r['label'] for r in rs])
    qa = np.unique(np.quantile(a, np.linspace(0, 1, 60)))
    qb = np.unique(np.quantile(b, np.linspace(0, 1, 60))) if kb else [np.inf]
    best = None
    for ta in qa:
        for tb in qb:
            blk = (a >= ta) | ((b >= tb) if kb else False)
            rec = blk[y == 1].mean()
            if rec + 1e-9 < target:
                continue
            fp = blk[y == 0].mean()
            if best is None or fp < best[0]:
                best = (fp, ta, tb, rec)
    return best

sets = (sys.argv[2].split('=')[1] if len(sys.argv) > 2 else 'sites,commons').split(',')
keys = list(series.values())
labels = list(series.keys())
for s in sets:
    rs = [r for r in rows if r['set'] == s and all(get(r, k) is not None for k in keys)]
    if not rs:
        continue
    npos = sum(r['label'] for r in rs)
    print(f'\n=== {s}: {len(rs)} images ({npos} with people) ===')
    res = []
    for (la, ka), (lb, kb) in itertools.combinations(zip(labels, keys), 2):
        b95 = best_or(rs, ka, kb, 0.95)
        b98 = best_or(rs, ka, kb, 0.98)
        res.append((b98[0] if b98 else 9, la + '  OR  ' + lb, b95, b98))
    for la, ka in zip(labels, keys):
        b95 = best_or(rs, ka, None, 0.95)
        b98 = best_or(rs, ka, None, 0.98)
        res.append((b98[0] if b98 else 9, la, b95, b98))
    res.sort()
    for fp98, name, b95, b98 in res[:15]:
        f = lambda b: f'{round(b[0]*100)}%' if b else '–'
        print(f'{name:60s}  FP@95 {f(b95):>4}  FP@98 {f(b98):>4}')
