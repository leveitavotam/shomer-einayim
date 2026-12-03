"""Review Gordon Art images allowed by the lenient policy."""
import base64
import json
from pathlib import Path
import subprocess
import time

from bs4 import BeautifulSoup
from inference import Models, download, public_get
from replay import GORDON, ROOT, gordon_urls, read, write, urljoin, urlsplit

OUT = ROOT / "gordon-art-study"
DEADLINE = time.monotonic() + 22 * 60


def discover():
    urls = gordon_urls()
    for page in range(1, 7):
        try:
            address = GORDON if page == 1 else f"{GORDON}page/{page}/"
            soup = BeautifulSoup(public_get(address, 4_000_000), "html.parser")
            for image in soup.select(".product img, img.attachment-woocommerce_thumbnail"):
                for field in ("data-src", "data-lazy-src", "src", "data-srcset", "srcset"):
                    value = image.get(field, "").strip()
                    if value:
                        url = urljoin(address, value.split(",")[0].split()[0])
                        if urlsplit(url).hostname in {"gordonart.co.il", "www.gordonart.co.il"} and "/uploads/" in url:
                            urls.append(url)
                            break
        except Exception:
            continue
    return list(dict.fromkeys(urls))[:60]


def checkpoint(state):
    write(OUT / "state.json", state)
    rows = list(state["scores"].values())
    candidates = [row for row in rows if row["allowed"] and row["dino"]["status"] in {"person", "uncertain"}]
    sample = sorted((row for row in rows if row["allowed"] and row["dino"]["status"] == "no-person"),
                    key=lambda row: row["sha"])[:8]
    review = [dict(row, preview="data:image/jpeg;base64," + base64.b64encode(
        (OUT / (row["sha"] + ".jpg")).read_bytes()).decode()) for row in candidates + sample]
    template = Path(__file__).with_name("review.html").read_text()
    (OUT / "review.html").write_text(template.replace("__ROWS__", json.dumps(review, ensure_ascii=False).replace("<", "\\u003c")))
    (OUT / "summary.md").write_text(
        f"# פספוסי ציורים — Gordon Art\n\n"
        f"- כתובות שנאספו: {len(state['manifest'])}\n- כתובות שטופלו: {len(state['urls'])}\n"
        f"- תמונות ייחודיות שנבדקו: {len(rows)}\n"
        f"- תמונות שהדרגה המקילה הציגה: {sum(r['allowed'] for r in rows)}\n"
        f"- חשדות לפי Grounding DINO: {sum(r['dino']['status'] == 'person' for r in candidates)}\n"
        f"- זיהויים גבוליים: {sum(r['dino']['status'] == 'uncertain' for r in candidates)}\n"
        f"- מדגם בקרה לבדיקה ידנית: {len(sample)}\n"
        f"- כשלים בהורדה או בפענוח: {sum('error' in x for x in state['urls'].values())}\n\n"
        "בדיקת Lite0 ו-BlazeFace בתצוגה מעל 64 פיקסלים לפי ספי 0.20/0.85. "
        "DINO נבדק רק בתמונות שעברו, עם סף 0.35 לזיהוי ו-0.20 למקרה גבולי. "
        "ההכרעה הסופית ידנית. להוריד review.html ולפתוח בדפדפן.\n", encoding="utf-8")
    def git(*args):
        return subprocess.run(["git", "-C", str(ROOT), *args], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    if git("add", "--", "gordon-art-study").returncode:
        raise RuntimeError("Private staging failed")
    changed = git("diff", "--cached", "--quiet").returncode
    if changed == 1:
        if git("commit", "-qm", "Checkpoint Gordon Art study").returncode or git(
            "push", "-q", "origin", "HEAD:refs/heads/threshold-study-results"
        ).returncode:
            raise RuntimeError("Private checkpoint failed")
    elif changed != 0:
        raise RuntimeError("Private checkpoint status failed")


def main():
    OUT.mkdir(exist_ok=True)
    state = read(OUT / "state.json", {"manifest": [], "urls": {}, "scores": {}})
    if not state["manifest"]:
        state["manifest"] = discover()
    checkpoint(state)
    old = read(ROOT / "scores.json", {})
    fresh = read(ROOT / "threshold-replay/state.json", {}).get("scores", {})
    models = Models()
    for index, url in enumerate(state["manifest"]):
        if time.monotonic() >= DEADLINE:
            break
        previous = state["urls"].get(url, {})
        if previous.get("sha") or previous.get("attempts", 0) >= 2:
            continue
        try:
            _, sha, image, error = download({"url": url})
            if error:
                state["urls"][url] = {"error": error, "attempts": previous.get("attempts", 0) + 1}
                continue
            if sha not in state["scores"]:
                first = fresh.get(sha, {})
                legacy = old.get(sha, {})
                score = first.get("sizes", {}).get("large") or legacy.get("sizes", {}).get("large")
                if score is None:
                    score = models.scores(image, "large")
                allowed = score["person"] < .20 and score["face"] < .85
                dino = None
                if allowed:
                    dino = first.get("dino") or legacy.get("reference") or models.reference(image)
                    image.thumbnail((600, 600))
                    image.save(OUT / (sha + ".jpg"), quality=77)
                state["scores"][sha] = {"sha": sha, "content_sha": sha, "allowed": allowed, "urls": [url],
                                        "scores": score, "dino": dino}
            elif url not in state["scores"][sha]["urls"]:
                state["scores"][sha]["urls"].append(url)
            state["urls"][url] = {"sha": sha}
        except Exception:
            state["urls"][url] = {"error": "scoring failed", "attempts": previous.get("attempts", 0) + 1}
        finally:
            if index % 6 == 5:
                checkpoint(state)
    checkpoint(state)
    if not state["scores"]:
        raise RuntimeError("No Gordon Art images could be scored")


if __name__ == "__main__":
    try:
        main()
    except Exception:
        raise SystemExit("Gordon Art study incomplete. See the private checkpoint.")
