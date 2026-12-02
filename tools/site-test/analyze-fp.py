"""
ניתוח חסימות שגויות בצילומים (D36/D37), מתוך report.json של בודק האתרים במצב אבחון.

לכל תמונה: הזיהויים (det) מהתוסף + תווית DETR ("חוות דעת שנייה": ≥0.5 אדם, <0.1 אין, ביניהם – לא נכלל).
בוחנים כללים שמסננים חלק מהזיהויים, ובודקים לכל כלל:
  - פספוסים: תמונות עם אדם (DETR) שהיו מאושרות לפי הכלל ← חייב להיות 0
  - חסימות שגויות: תמונות בלי אדם שעדיין נחסמות
מדפיס מספרים בלבד (בלי כתובות), כדי שאפשר יהיה להריץ גם ביומן ציבורי.

שימוש: python tools/site-test/analyze-fp.py report.json
"""
import json, sys, collections

rep = json.load(open(sys.argv[1]))
seen, imgs = set(), []
for site in rep['sites']:
    for e in site.get('log', []):
        u = e.get('url', '')
        if not u.startswith('http') or u in seen:
            continue
        if 'det' not in e:
            if not e.get('ok'):
                continue            # נחסם מסיבה אחרת (פורמט, הנפשה, שגיאה) – לא רלוונטי לכללי הזיהוי
            e = {**e, 'det': []}     # אושר: אין זיהויים
        seen.add(u)
        p = (e.get('second') or {}).get('person')
        if p is None:
            continue
        label = 1 if p >= 0.5 else (0 if p < 0.1 else None)
        if label is None:
            continue
        w, h, disp = e.get('w') or 0, e.get('h') or 0, e.get('displayPx') or 0
        # גובה הדמות הגדולה כפי שהיא נראית על המסך, בפיקסלים (hmax מ-DETR, אם נרשם)
        shown_h = disp * h / max(w, h) if disp and w and h else h
        hmax = (e.get('second') or {}).get('hmax')
        imgs.append({'label': label, 'det': e['det'], 'disp': disp, 'w': w, 'h': h,
                     'host': site['host'], 'ok': e['ok'], 'person_px': round(hmax * shown_h) if hmax is not None else None})

pos = [i for i in imgs if i['label'] == 1]
neg = [i for i in imgs if i['label'] == 0]
print(f'images with detail+label: {len(imgs)} (people {len(pos)}, no people {len(neg)})')
print(f'today: missed {sum(i["ok"] for i in pos)}, false blocks {sum(not i["ok"] for i in neg)} ({sum(not i["ok"] for i in neg) / max(1, len(neg)):.0%})')


CLEAR_PX = (60, 100, 150)


def evaluate(name, keep):
    """keep(det, img) -> האם הזיהוי עדיין חוסם לפי הכלל"""
    blocked = lambda i: any(keep(d, i) for d in i['det'])
    missed = [i for i in pos if not blocked(i)]
    miss = len(missed)
    fp = sum(blocked(i) for i in neg)
    # פספוס "ברור": הדמות נראית על המסך בגובה של לפחות CLEAR_PX פיקסלים (לפי DETR)
    clear = {c: sum(1 for i in missed if (i['person_px'] or 0) >= c) for c in CLEAR_PX}
    unknown = sum(1 for i in missed if i['person_px'] is None)
    cl = '  '.join(f'>={c}px:{n}' for c, n in clear.items())
    print(f'{name:58s} missed {miss:3d} [{cl}{f"  ?:{unknown}" if unknown else ""}]   false blocks {fp:4d} ({fp / max(1, len(neg)):.0%})')
    return miss, fp


# ---- מאיפה מגיעות החסימות השגויות?
def only(kind):
    return sum(1 for i in neg if i['det'] and all(d['k'] == kind for d in i['det']))
print(f'\nfalse blocks with only face detections: {only("f")}, only person: {only("p")}, '
      f'both: {sum(1 for i in neg if {d["k"] for d in i["det"]} == {"p", "f"})}')
print(f'people images caught ONLY by face: {sum(1 for i in pos if i["det"] and all(d["k"] == "f" for d in i["det"]))}')
print(f'people images caught ONLY by tiles (not whole image): {sum(1 for i in pos if i["det"] and all(d["t"] > 0 for d in i["det"]))}')

# התפלגות: הזיהוי החזק ביותר לכל תמונה, לפי סוג
def strongest(i, k):
    return max([d['s'] for d in i['det'] if d['k'] == k] or [0])
for k in ('p', 'f'):
    for lab, group in (('people', pos), ('no people', neg)):
        c = collections.Counter()
        for i in group:
            s = strongest(i, k)
            if s:
                c[min(9, int(s * 10)) / 10] += 1
        print(f'strongest {"person" if k == "p" else "face"} score, {lab:9s}:', dict(sorted(c.items())))

print('\n---- rules (must keep "missed" at 0):')
evaluate('today (all detections block)', lambda d, i: True)
for thr in (0.35, 0.4, 0.45, 0.5, 0.6, 0.7):
    evaluate(f'face needs score >= {thr}', lambda d, i, thr=thr: d['k'] == 'p' or d['s'] >= thr)
for fw in (0.05, 0.08, 0.1, 0.15):
    for thr in (0.5, 0.6, 0.7):
        evaluate(f'face smaller than {fw} of tile width needs >= {thr}',
                 lambda d, i, fw=fw, thr=thr: d['k'] == 'p' or d.get('fw', 1) >= fw or d['s'] >= thr)
for thr in (0.15, 0.2, 0.25, 0.3):
    evaluate(f'tile detections (not whole image) need >= {thr}', lambda d, i, thr=thr: d['t'] == 0 or d['s'] >= thr)
for thr in (0.15, 0.2, 0.25):
    evaluate(f'person needs >= {thr}', lambda d, i, thr=thr: d['k'] == 'f' or d['s'] >= thr)
for a in (0.01, 0.02, 0.05):
    for thr in (0.2, 0.3):
        evaluate(f'person box under {a} of tile area needs >= {thr}',
                 lambda d, i, a=a, thr=thr: d['k'] == 'f' or d['a'] >= a or d['s'] >= thr)

# ---- שילובים: סף אדם × סף פנים, וכלל "דמות קטנה" (זיהוי רק באריח) מחמיר פחות
print('\n---- grid: person threshold x face threshold')
for pt in (0.12, 0.13, 0.15, 0.18, 0.2, 0.25, 0.3):
    for ft in (0.3, 0.4, 0.5, 0.6, 0.7, 0.85, 2):
        evaluate(f'person >= {pt}, face >= {"off" if ft > 1 else ft}',
                 lambda d, i, pt=pt, ft=ft: d['s'] >= (pt if d['k'] == 'p' else ft))
print('\n---- whole image keeps today\'s thresholds; tile-only detections need more')
for pt in (0.15, 0.2, 0.25, 0.3):
    for ft in (0.4, 0.5, 0.7):
        evaluate(f'tiles: person >= {pt}, face >= {ft}',
                 lambda d, i, pt=pt, ft=ft: d['t'] == 0 and d['s'] >= (0.12 if d['k'] == 'p' else 0.3)
                 or d['s'] >= (pt if d['k'] == 'p' else ft))
