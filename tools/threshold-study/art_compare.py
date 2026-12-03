"""Compare TinyCLIP and DINO, keeping blind review separate from scores."""
import base64
import hashlib
import json
from pathlib import Path
import subprocess
import sys
import time

import numpy as np
import onnxruntime as ort
from PIL import Image
from inference import Models, download
from replay import ROOT, read, write

OUT = ROOT / "art-detector-comparison"
START = time.monotonic()


def score_clip(session, image):
    size = session.get_inputs()[0].shape[2]
    factor = size / min(image.size)
    resized = image.resize(tuple(max(size, round(d * factor)) for d in image.size), Image.Resampling.BILINEAR)
    x, y = (resized.width - size) // 2, (resized.height - size) // 2
    pixels = np.asarray(resized.crop((x, y, x + size, y + size)), dtype=np.float32).transpose(2, 0, 1)[None] / 255.
    return float(session.run(None, {"image": pixels})[0].reshape(-1)[0])


def rank(value):
    return hashlib.sha256(value.encode()).hexdigest()


def push():
    def git(*args):
        return subprocess.run(["git", "-C", str(ROOT), *args], check=True, capture_output=True)
    git("add", "--", OUT.name)
    if subprocess.run(["git", "-C", str(ROOT), "diff", "--cached", "--quiet"]).returncode == 1:
        git("commit", "-qm", "Checkpoint artwork detector comparison")
        git("push", "-q", "origin", "HEAD:refs/heads/threshold-study-results")


def checkpoint(state, labels):
    write(OUT / "scores.json", state)
    rows = state["scores"]
    blind = []
    for sha, row in sorted(rows.items(), key=lambda pair: rank(pair[0])):
        if row["cohort"] == "previous-gordon":
            continue
        preview = base64.b64encode((OUT / "images" / (sha + ".jpg")).read_bytes()).decode()
        blind.append({"sha": sha, "content_sha": sha, "urls": [], "preview": "data:image/jpeg;base64," + preview})
    template = Path(__file__).with_name("review.html").read_text()
    # Use a distinct local-storage namespace and remove the score UI in the blind report.
    template = template.replace("shomer-threshold-study-v1", "shomer-art-blind-v1")
    template = template.replace("threshold-study-labels.json", "art-blind-labels.json")
    template = template.replace('<details id="details">', '<details id="details" style="display:none">')
    (OUT / "review.html").write_text(template.replace("__ROWS__", json.dumps(blind)), encoding="utf-8")
    known = {sha: row for sha, row in rows.items() if labels.get(sha) == "block"}
    lines = ["# השוואת גלאים לאיורים", "",
             f"- תמונות עם שני ציונים: {len(rows)}", f"- תמונות חדשות להכרעה עיוורת: {len(blind)}",
             f"- פספוסים שכבר אושרו והותאמו מחדש לפי SHA-256: {len(known)}",
             f"- כתובות שלא עובדו בהצלחה: {sum('error' in v for v in state['urls'].values())}",
             f"- שניות עיבוד בניסיון זה: {time.monotonic() - START:.1f}", "",
             "TinyCLIP 8M INT8 משתמש במודל ובייצוא של הבדיקה הקודמת. DINO משמש להשוואה.",
             "דוח ההכרעה מציג את התמונות בלי ציונים. רק סימון ידני של ״להציג״ ייחשב כדוגמה שלילית מאומתת.",
             "ציונים מחישובים שונים אינם באותו סולם.", "",
             "| גלאי | סף | זיהוי מתוך הפספוסים שכבר אושרו |", "|---|---:|---:|"]
    for model, thresholds in (("tinyclip", (.3, .4, .5, .6, .7, .8, .9)), ("dino", (.20, .35, .45, .55))):
        for threshold in thresholds:
            hits = sum(row[model] >= threshold for row in known.values())
            lines.append(f"| {model} | {threshold:.2f} | {hits}/{len(known)} |")
    (OUT / "summary.md").write_text("\n".join(lines) + "\n", encoding="utf-8")
    push()


def main():
    (OUT / "images").mkdir(parents=True, exist_ok=True)
    art = read(ROOT / "gordon-art-study/state.json")["scores"]
    labels = read(ROOT / "gordon-art-study/manual-labels.json")
    state = read(OUT / "scores.json", {"urls": {}, "scores": {}})
    bench = read(Path(sys.argv[1]))
    candidates = [(r["urls"][0], "previous-gordon", sha) for sha, r in art.items() if sha in labels]
    controls = sorted(((sha, r) for sha, r in art.items() if not r["allowed"]), key=lambda pair: rank(pair[0]))
    candidates.extend((r["urls"][0], "new-gordon", sha) for sha, r in controls[:16])
    commons = sorted((r for r in bench["rows"] if r["set"] == "commons" and r["label"] == 0),
                     key=lambda r: rank(r["url"]))
    candidates.extend((row["url"], "commons-control", None) for row in commons[:24])
    checkpoint(state, labels)
    options = ort.SessionOptions()
    options.intra_op_num_threads = 4
    clip = ort.InferenceSession("models/tinyclip8m_int8.onnx", sess_options=options, providers=["CPUExecutionProvider"])
    # The DINO loader does not require MediaPipe detector weights.
    dino = Models.__new__(Models)
    for index, (url, cohort, expected) in enumerate(candidates):
        if time.monotonic() - START > 18 * 60:
            break
        entry = state["urls"].get(url, {})
        if entry.get("sha") or entry.get("attempts", 0) >= 2:
            continue
        attempts = entry.get("attempts", 0) + 1
        try:
            _, sha, image, error = download({"url": url})
            if error or (expected and sha != expected):
                state["urls"][url] = {"error": error or "source bytes changed", "attempts": attempts}
                continue
            if sha not in state["scores"]:
                reference = art.get(sha, {}).get("dino") or dino.reference(image)
                score = score_clip(clip, image)
                image.thumbnail((500, 500))
                image.save(OUT / "images" / (sha + ".jpg"), quality=75)
                state["scores"][sha] = {"cohort": cohort, "url": url, "tinyclip": score, "dino": reference["score"]}
            state["urls"][url] = {"sha": sha}
        except Exception as error:
            state["urls"][url] = {"error": type(error).__name__, "attempts": attempts}
        finally:
            if index % 8 == 7:
                checkpoint(state, labels)
    checkpoint(state, labels)
    if not state["scores"]:
        raise RuntimeError("No paired model scores")


if __name__ == "__main__":
    try:
        main()
    except Exception:
        raise SystemExit("Artwork comparison incomplete. See the private checkpoint.")
