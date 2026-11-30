"""ממיר קובץ .py עם תאים מסומנים ב-'# %%' (ו-'# %% [markdown]') למחברת .ipynb. שימוש: python tools/py2ipynb.py in.py out.ipynb"""
import json, sys

src = open(sys.argv[1], encoding='utf-8').read().split('\n')
cells, cur, kind = [], [], None

def flush():
    if kind is None:
        return
    lines = cur[:]
    while lines and not lines[-1].strip():
        lines.pop()
    if kind == 'markdown':
        lines = [l[2:] if l.startswith('# ') else l.lstrip('#') for l in lines]
    body = [l + '\n' for l in lines]
    if body:
        body[-1] = body[-1].rstrip('\n')
    cell = {'cell_type': kind, 'metadata': {}, 'source': body}
    if kind == 'code':
        cell.update(execution_count=None, outputs=[])
    cells.append(cell)

for line in src:
    if line.startswith('# %%'):
        flush()
        kind = 'markdown' if '[markdown]' in line else 'code'
        cur = []
    elif kind is not None:
        cur.append(line)
flush()
nb = {'cells': cells, 'metadata': {'kernelspec': {'display_name': 'Python 3', 'language': 'python', 'name': 'python3'},
                                   'language_info': {'name': 'python'}}, 'nbformat': 4, 'nbformat_minor': 5}
json.dump(nb, open(sys.argv[2], 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
print(len(cells), 'cells')
