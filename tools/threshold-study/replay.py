"""Replay historical scores and score a bounded set of uncovered cases."""
import base64
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor
import hashlib
import json
import os
from pathlib import Path
import re
import select
import subprocess
import sys
import tempfile
import time
from urllib.parse import urljoin, urlsplit

from bs4 import BeautifulSoup
from inference import Models, download, public_get, tiles

ROOT = Path("private-output")
OUT = ROOT / "threshold-replay"
PREVIEWS = OUT / "previews"
SOURCE = Path("private-input")
BASE = "0.20/0.85"
TARGET = "0.60/0.65"
POLICIES = {BASE: (.20, .85), TARGET: (.60, .65), "0.60/0.85": (.60, .85), "0.20/0.65": (.20, .65)}
GORDON = "https://gordonart.co.il/product-category/figurative-paintings-wall-art-prints/"
DETR = "Xenova/detr-resnet-50"
PHASE = sys.argv[1] if len(sys.argv) > 1 else "replay"
START = time.monotonic()
RUNTIME_START = int(Path("/tmp/threshold-start").read_text()) if Path("/tmp/threshold-start").exists() else int(time.time())
STOP = RUNTIME_START + 19 * 60
IMAGE_BUDGET = 48
DINO_BUDGET = 8


def read(path, default=None):
    return json.loads(path.read_text()) if path.exists() else default


def write(path, value):
    tmp = path.with_suffix(".tmp")
    tmp.write_text(json.dumps(value, ensure_ascii=False, separators=(",", ":")))
    tmp.replace(path)


def checkpoint():
    def git(*args):
        return subprocess.run(["git", "-C", str(ROOT), *args], capture_output=True)
    if git("add", "--", "threshold-replay").returncode:
        raise RuntimeError("Could not stage private checkpoint")
    status = git("diff", "--cached", "--quiet").returncode
    if status == 0:
        return
    if status != 1 or git("commit", "-qm", "Threshold replay checkpoint").returncode:
        raise RuntimeError("Could not commit private checkpoint")
    if git("push", "-q", "origin", "HEAD:refs/heads/threshold-study-results").returncode:
        raise RuntimeError("Could not push private checkpoint; see REPORTS_TOKEN and branch permissions")


def bucket(value):
    return "unknown" if not value else "small" if value <= 64 else "large"


def valid_scores(person, face):
    return all(isinstance(x, (int, float)) and 0 <= x <= 1 for x in (person, face))


def detr_status(ref):
    if ref is None:
        return "unavailable"
    return "person" if ref >= .50 else "no-person" if ref < .10 else "uncertain"


def decisions(p, f):
    return {name: p >= pt or f >= ft for name, (pt, ft) in POLICIES.items()}


def reason(row):
    d = row["decisions"]
    ref = row["detr"]["status"]
    if d[BASE] and not d[TARGET] and ref == "no-person":
        return None
    if not d[TARGET] and ref == "person":
        return "possible-miss"
    if d[TARGET] and ref == "no-person":
        return "possible-false-block"
    if d[TARGET] != d[BASE] or (row["cohort"] == "gordon-art" and ref in {"uncertain", "unavailable"}):
        return "changed-" + ref if d[TARGET] != d[BASE] else "gordon-needs-review"
    dino = row.get("dino") or {}
    if ref in {"uncertain", "unavailable"} and dino.get("status") in {"person", "no-person"}:
        if d[TARGET] != (dino["status"] == "person"):
            return "dino-disagreement"
    if ref in {"person", "no-person"} and int(row["sha"][:8], 16) % 40 == 0:
        return "agreement-sample"
    return None


def historical(report, bench, url_state):
    rows, seen = [], set()

    def add(cohort, url, display, p, f, ref, method, label=None):
        if not url.startswith(("http://", "https://")) or url.endswith("…"):
            return
        group = bucket(display)
        key = (cohort, url, group)
        if key in seen or not valid_scores(p, f):
            return
        seen.add(key)
        sha = hashlib.sha256(json.dumps(key).encode()).hexdigest()
        observed_sha = url_state.get(url, {}).get("sha")
        rows.append({
            "sha": sha, "content_sha": None, "preview_sha": observed_sha,
            "cohort": cohort, "urls": [url], "display": display, "size": group,
            "scores": {"person": p, "face": f}, "method": method,
            "decisions": decisions(p, f), "detr": {"score": ref, "status": detr_status(ref)},
            "dino": None, "bench_label": label,
        })

    # Prefer the occurrence carrying reference and tile provenance.
    entries = [e for site in report["sites"] for e in site.get("log", [])]
    entries.sort(key=lambda e: (e.get("second", {}).get("person") is None, not e.get("tiles")))
    for e in entries:
        p, f = e.get("pmax"), e.get("fmax")
        w, h, display = e.get("w"), e.get("h"), e.get("displayPx") or 0
        if not valid_scores(p, f) or not w or not h or e.get("reason") not in {"person", "face", "no-person"}:
            continue
        if e.get("tiles"):
            expected = [[x2 - x, y2 - y] for x, y, x2, y2 in tiles(w, h, bucket(display))]
            if e["tiles"] != expected:
                continue
        elif not e.get("ok"):
            continue
        add("site-test", e.get("url", ""), display, p, f, e.get("second", {}).get("person"), "browser-history")
    for e in bench["rows"]:
        score = e["scores"].get("current (Lite0+face, tiles)", {})
        label = e.get("label")
        # Site labels are already bucketed by the benchmark's <.10 / >=.50 rule.
        ref = label if e["set"] == "sites" and label in (0, 1) else None
        add("bench-" + e["set"], e["url"], e.get("display") or 0, score.get("person"), score.get("face"),
            ref, "python-bench-history", label)
    return rows


def gordon_urls():
    result = []
    pages = [GORDON, GORDON + "page/2/"]
    for page in pages:
        try:
            soup = BeautifulSoup(public_get(page, 4_000_000), "html.parser")
            images = soup.select("li.product img, .product img, img.attachment-woocommerce_thumbnail, img.wp-post-image")
            for image in images:
                for field in ("data-src", "data-lazy-src", "src", "data-srcset", "srcset"):
                    src = image.get(field)
                    if not src:
                        continue
                    url = urljoin(GORDON, src.split(",")[0].split()[0])
                    if urlsplit(url).hostname not in {"gordonart.co.il", "www.gordonart.co.il"} or "/uploads/" not in url:
                        continue
                    if url not in result:
                        result.append(url)
                    break
        except Exception:
            continue
    if not result:
        try:
            api = "https://gordonart.co.il/wp-json/wc/store/v1/products"
            categories = json.loads(public_get(api + "/categories?slug=figurative-paintings-wall-art-prints", 1_000_000))
            if categories:
                for product in json.loads(public_get(api + "?per_page=32&category=" + str(int(categories[0]["id"])), 4_000_000)):
                    result.extend(i["src"] for i in product.get("images", [])[:1] if i.get("src"))
        except Exception:
            pass
    return list(dict.fromkeys(result))[:32]


class Detr:
    def __enter__(self):
        self.proc = subprocess.Popen(["node", str(Path(__file__).with_name("detr.mjs"))],
                                     stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL)
        return self

    def __exit__(self, *args):
        self.proc.kill()
        self.proc.wait()

    def score(self, image):
        with tempfile.NamedTemporaryFile(suffix=".png") as tmp:
            image.save(tmp.name)
            self.proc.stdin.write((tmp.name + "\n").encode())
            self.proc.stdin.flush()
            while select.select([self.proc.stdout], [], [], max(0, min(75, STOP - time.time())))[0]:
                line = self.proc.stdout.readline()
                if not line:
                    break
                try:
                    result = json.loads(line)
                    if isinstance(result, dict):
                        return result.get("person")
                except (ValueError, TypeError):
                    continue
        raise TimeoutError("DETR did not produce a score")


def preview_path(sha):
    if sha:
        for directory in (PREVIEWS, ROOT / "review-images"):
            path = directory / (sha + ".jpg")
            if path.exists():
                return path
    return None


def save_preview(image, sha):
    path = PREVIEWS / (sha + ".jpg")
    if not path.exists():
        im = image.copy()
        im.thumbnail((500, 500))
        im.save(path, quality=72, optimize=True)


def fresh_rows(fresh, old_scores):
    rows = []
    for sha, entry in fresh["scores"].items():
        refs = defaultdict(set)
        for url, item in fresh["urls"].items():
            if item.get("sha") == sha:
                for group in item["groups"]:
                    refs[group].add(url)
        for cohort, urls in refs.items():
            for size, measured in entry["sizes"].items():
                if not any(size in fresh["urls"][url]["sizes"] for url in urls):
                    continue
                p, f = measured["person"], measured["face"]
                ref = entry.get("detr")
                rows.append({
                    "sha": hashlib.sha256(f"{sha}:{cohort}:{size}".encode()).hexdigest(),
                    "content_sha": sha, "preview_sha": sha, "cohort": cohort, "urls": sorted(urls),
                    "size": size, "scores": {"person": p, "face": f}, "method": "verified-python",
                    "decisions": decisions(p, f), "detr": {"score": ref, "status": detr_status(ref)},
                    "dino": entry.get("dino") or old_scores.get(sha, {}).get("reference"),
                })
    return rows


def metrics(rows, model):
    aggregates = {}
    for row in rows:
        ref = row.get(model) or {}
        label = ref.get("status", "unavailable")
        key = (row["cohort"], row["size"], model)
        entry = aggregates.setdefault(key, {"people": 0, "no_person": 0, "uncertain_or_unavailable": 0,
                                            "policies": {p: {"possible_miss": 0, "possible_false_block": 0} for p in POLICIES}})
        entry[{"person": "people", "no-person": "no_person"}.get(label, "uncertain_or_unavailable")] += 1
        for policy, block in row["decisions"].items():
            entry["policies"][policy]["possible_miss"] += label == "person" and not block
            entry["policies"][policy]["possible_false_block"] += label == "no-person" and block
    return {" / ".join(k): v for k, v in aggregates.items()}


def report(rows, fresh, timings, phase, embed=False):
    review = []
    for row in rows:
        why = reason(row)
        if why:
            review.append({**row, "reason": why})
    review.sort(key=lambda r: (r["reason"] == "agreement-sample", r["cohort"] != "gordon-art", r["sha"]))
    write(OUT / "scores.json", rows)
    write(OUT / "review.json", review)
    md = ["# ניסוי הספים", "", f"- שלב: {phase}", f"- רשומות ניתוח: {len(rows)}", f"- תור הכרעה: {len(review)}",
          f"- כתובות Gordon Art שנאספו: {len(fresh['gordon'])}", f"- תמונות חדשות עם SHA-256: {len(fresh['scores'])}",
          "- DETR: אדם ≥ 0.50, ללא אדם < 0.10, וביניהם לא ברור. ציוני benchmark המציינים 0 או 1 הם תוויות, לא ציוני ודאות.",
          "- מדגמי העבר נפרדים. שחזור לפי כתובת אינו אימות שהקובץ בכתובת עדיין זהה.",
          "- סיכומי Grounding DINO בקובץ נפרד. מדגם ממוקד ואינו בר־השוואה ישירה לכלל DETR.",
          "", "## זמנים (שניות)", ""]
    md.extend(f"- {k}: {v:.1f}" for k, v in timings.items())
    sets = metrics(rows, "detr")
    write(OUT / "metrics-detr.json", sets)
    write(OUT / "metrics-dino.json", metrics([r for r in rows if r.get("dino")], "dino"))
    md += ["", "## השוואת הספים מול DETR", "", "| מדגם וגודל | אדם | ללא אדם | בלי הכרעה | ספים | חשד לפספוס | חשד לחסימה שגויה |", "|---|---:|---:|---:|---|---:|---:|"]
    for k, m in sorted(sets.items()):
        for policy, v in m["policies"].items():
            md.append(f"| {k} | {m['people']} | {m['no_person']} | {m['uncertain_or_unavailable']} | {policy} | {v['possible_miss']} | {v['possible_false_block']} |")
    (OUT / "summary.md").write_text("\n".join(md) + "\n")
    if embed:
        for row in review:
            path = preview_path(row.get("preview_sha")) or preview_path(fresh["previews"].get(row["urls"][0]))
            row["preview"] = "data:image/jpeg;base64," + base64.b64encode(path.read_bytes()).decode() if path else None
        template = Path(__file__).with_name("review.html").read_text()
        content = json.dumps(review, ensure_ascii=False).replace("<", "\\u003c")
        (OUT / "review.html").write_text(template.replace("__ROWS__", content))


def process_fresh(fresh, historical_rows, old_scores, timings):
    start = time.monotonic()
    if not fresh["gordon"]:
        fresh["gordon"] = gordon_urls()
    timings["gordon_discovery"] = time.monotonic() - start
    write(OUT / "state.json", fresh)
    checkpoint()
    if os.getenv("INFERENCE_READY") != "1":
        return
    manifest = read(ROOT / "manifest.json", {"items": []})
    history_urls = {r["urls"][0] for r in historical_rows if r["detr"]["status"] != "unavailable"}
    queue = {}
    for url in fresh["gordon"]:
        queue[url] = {"url": url, "groups": ["gordon-art"], "sizes": ["large"]}
    for item in manifest["items"]:
        groups = item["groups"]
        if any(g.startswith("rami-levy-plates") for g in groups) or ("regression" in groups and item["url"] not in history_urls):
            queue.setdefault(item["url"], item)
    stage = time.monotonic()
    dino_count = 0
    processed = 0
    models = Models()
    with Detr() as detector:
        for url, item in queue.items():
            if processed >= IMAGE_BUDGET or time.time() >= STOP - 100:
                break
            previous = fresh["urls"].get(url, {})
            if previous.get("complete") or previous.get("attempts", 0) >= 2:
                continue
            processed += 1
            result = {"attempts": previous.get("attempts", 0) + 1, "groups": item["groups"], "sizes": item["sizes"]}
            try:
                _, sha, image, error = download(item)
                if error:
                    result["error"] = error
                    continue
                result["sha"] = sha
                old = old_scores.get(sha, {})
                scores = fresh["scores"].setdefault(sha, {"sizes": old.get("sizes", {}).copy(), "dino": old.get("reference")})
                for size in item["sizes"]:
                    if size not in scores["sizes"]:
                        scores["sizes"][size] = models.scores(image, size)
                save_preview(image, sha)
                if scores.get("detr") is None:
                    scores["detr"] = detector.score(image)
                if scores.get("detr") is None:
                    result["error"] = "DETR did not return a result"
                    continue
                if (os.getenv("DINO_READY") == "1" and dino_count < DINO_BUDGET
                        and not scores.get("dino") and ("gordon-art" in item["groups"] or detr_status(scores["detr"]) == "uncertain")
                        and time.time() < STOP - 100):
                    dino_count += 1
                    try:
                        scores["dino"] = models.reference(image)
                    except Exception:
                        scores["dino_error"] = True
                result["complete"] = True
            except Exception as error:
                result["error"] = type(error).__name__
                if isinstance(error, (TimeoutError, BrokenPipeError)):
                    break
            finally:
                fresh["urls"][url] = result
                if processed % 8 == 0:
                    write(OUT / "state.json", fresh)
                    checkpoint()
    timings["fresh_detr_mediapipe_and_optional_dino"] = time.monotonic() - stage


def prepare_previews(rows, fresh):
    start = time.monotonic()
    selected = {}
    for row in rows:
        url = row["urls"][0]
        if reason(row) and not preview_path(row.get("preview_sha")) and not fresh["previews"].get(url):
            if fresh["preview_attempts"].get(url, 0) < 2:
                selected.setdefault(url, {"url": url})
    with ThreadPoolExecutor(max_workers=12) as pool:
        items = list(selected.values())
        for offset in range(0, len(items), 24):
            if time.time() >= STOP - 35:
                break
            for item, sha, image, error in pool.map(download, items[offset:offset + 24]):
                url = item["url"]
                fresh["preview_attempts"][url] = fresh["preview_attempts"].get(url, 0) + 1
                if not error:
                    save_preview(image, sha)
                    fresh["previews"][url] = sha
            write(OUT / "state.json", fresh)
            if offset % 96 == 0:
                checkpoint()
    return time.monotonic() - start


def main():
    PREVIEWS.mkdir(parents=True, exist_ok=True)
    fresh = read(OUT / "state.json", {"gordon": [], "scores": {}, "urls": {}, "previews": {}, "preview_attempts": {}})
    historical_report = read(SOURCE / "report.json")
    benchmark = read(SOURCE / "bench.json")
    url_state = read(ROOT / "url-state.json", {})
    old_scores = read(ROOT / "scores.json", {})
    rows = historical(historical_report, benchmark, url_state)
    timings = {"historical_replay": time.monotonic() - START}
    if PHASE == "replay":
        report(rows + fresh_rows(fresh, old_scores), fresh, timings, "ציונים היסטוריים")
        checkpoint()
        return
    timings["setup_and_first_checkpoint"] = max(0, time.time() - RUNTIME_START)
    try:
        process_fresh(fresh, rows, old_scores, timings)
        combined = rows + fresh_rows(fresh, old_scores)
        timings["review_image_downloads"] = prepare_previews(combined, fresh)
    finally:
        write(OUT / "state.json", fresh)
        report(rows + fresh_rows(fresh, old_scores), fresh, timings, "הרצה מהירה", embed=True)
        checkpoint()


if __name__ == "__main__":
    try:
        main()
    except Exception:
        # The runner is public. Python errors may contain a URL or a private filename.
        print("Threshold replay could not complete; check the latest private checkpoint.", file=sys.stderr)
        sys.exit(1)
