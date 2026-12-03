import hashlib, io, ipaddress, math, socket
from urllib.parse import urljoin, urlsplit

import requests
from PIL import Image, ImageOps

MAX_BYTES = 12 * 1024 * 1024

def public_get(url, limit):
    for _ in range(5):
        parsed = urlsplit(url)
        if parsed.scheme not in {"http", "https"} or not parsed.hostname or parsed.username or parsed.password:
            raise ValueError("invalid public URL")
        ips = socket.getaddrinfo(parsed.hostname, parsed.port or (443 if parsed.scheme == "https" else 80))
        if any(not ipaddress.ip_address(ip[4][0]).is_global for ip in ips):
            raise ValueError("non-public address")
        with requests.get(url, timeout=(6, 12), allow_redirects=False, stream=True,
                          headers={"User-Agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/142.0.0.0 Safari/537.36"}) as response:
            if response.is_redirect:
                url = urljoin(url, response.headers["Location"])
                continue
            response.raise_for_status()
            data = bytearray()
            for part in response.iter_content(65536):
                data.extend(part)
                if len(data) > limit:
                    raise ValueError("download exceeds size limit")
            return bytes(data)
    raise ValueError("too many redirects")


def download(item):
    try:
        data = public_get(item["url"], MAX_BYTES)
        with Image.open(io.BytesIO(data)) as original:
            animated = getattr(original, "is_animated", False)
            if animated:
                return item, None, None, "animated"
            im = ImageOps.exif_transpose(original).convert("RGBA")
            background = Image.new("RGBA", im.size, "white")
            background.alpha_composite(im)
            return item, hashlib.sha256(data).hexdigest(), background.convert("RGB"), None
    except (requests.RequestException, OSError, ValueError, Image.DecompressionBombError) as error:
        return item, None, None, str(error)[:220]


def tiles(w, h, size):
    yield (0, 0, w, h)
    long, short = max(w, h), min(w, h)
    if size == "small" or long <= 64 or short < 16:
        return
    aspect = long / short
    if aspect >= 2:
        n = min(8, math.ceil((aspect - .2) / .8))
        cols, rows = (n, 1) if w >= h else (1, n)
    else:
        cols = rows = 3 if long > 1600 else 2
    tw, th = w / (cols - (cols - 1) * .2), h / (rows - (rows - 1) * .2)
    rounded = lambda v: math.floor(v + .5)
    for row in range(rows):
        for col in range(cols):
            x, y = rounded(col * tw * .8), rounded(row * th * .8)
            yield (x, y, x + rounded(tw), y + rounded(th))


class Models:
    def __init__(self):
        import mediapipe as mp
        import torch
        torch.set_num_threads(4)
        vision = mp.tasks.vision
        base = mp.tasks.BaseOptions
        self.person = vision.ObjectDetector.create_from_options(vision.ObjectDetectorOptions(
            base_options=base(model_asset_path="models/object.tflite"),
            category_allowlist=["person"], max_results=25, score_threshold=.05))
        self.face = vision.FaceDetector.create_from_options(vision.FaceDetectorOptions(
            base_options=base(model_asset_path="models/face.tflite"), min_detection_confidence=.05))

    def scores(self, image, size):
        import mediapipe as mp
        import numpy as np
        if max(image.size) <= 24:
            return {"tiny": True, "tiles": [], "person": 0., "face": 0.}
        rows = []
        for box in tiles(*image.size, size):
            part = image.crop(box)
            part.thumbnail((2048, 2048), Image.Resampling.BILINEAR)
            frame = mp.Image(image_format=mp.ImageFormat.SRGB, data=np.ascontiguousarray(np.asarray(part)))
            p = max((c.score for d in self.person.detect(frame).detections for c in d.categories), default=0.)
            f = max((c.score for d in self.face.detect(frame).detections for c in d.categories), default=0.)
            rows.append({"box": box, "person": p, "face": f})
        return {"tiny": False, "tiles": rows, "person": max(r["person"] for r in rows), "face": max(r["face"] for r in rows)}

    def reference(self, image):
        import torch
        from transformers import AutoModelForZeroShotObjectDetection, AutoProcessor
        if not hasattr(self, "dino"):
            self.processor = AutoProcessor.from_pretrained("models/dino", local_files_only=True)
            self.dino = AutoModelForZeroShotObjectDetection.from_pretrained("models/dino", local_files_only=True).eval()
        data = self.processor(images=image, text="person. human face. human figure in a painting. drawn person.", return_tensors="pt")
        with torch.inference_mode():
            output = self.dino(**data)
        result = self.processor.post_process_grounded_object_detection(
            output, data.input_ids, threshold=.20, text_threshold=.20,
            target_sizes=[(image.height, image.width)])[0]
        top = sorted(zip(result["scores"].tolist(), result["boxes"].tolist(),
                         map(str, result.get("text_labels", result.get("labels", [])))), reverse=True)[:6]
        score = top[0][0] if top else 0.
        return {"status": "person" if score >= .35 else "uncertain" if score >= .20 else "no-person",
                "score": score, "boxes": top}


