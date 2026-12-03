"""יוצר תמונות בדיקה צבעוניות (ראו fake-vision_bundle.mjs). שימוש: python3 make-fixtures.py <dir>"""
import sys
import wave
from pathlib import Path
from PIL import Image, ImageDraw

out = Path(sys.argv[1])
out.mkdir(parents=True, exist_ok=True)


def card(name, color, size=(400, 300)):
    im = Image.new('RGB', size, (200, 200, 200))
    if color:
        d = ImageDraw.Draw(im)
        w, h = size
        d.rectangle([w // 3, h // 3, 2 * w // 3, 2 * h // 3], fill=color)
    im.save(out / name)


card('gray.png', None)
card('disk-gray.png', None, (263, 249))
card('red.png', (255, 0, 0))
card('green.png', (0, 255, 0))
card('blue.png', (0, 0, 255))
card('magenta.png', (255, 0, 255))
card('big.jpg', None, (1600, 1200))

# אדום קטן בפינה של תמונה גדולה: נתפס רק בבדיקה בחלקים
im = Image.new('RGB', (1600, 1200), (200, 200, 200))
ImageDraw.Draw(im).rectangle([1500, 1100, 1560, 1160], fill=(255, 0, 0))
im.save(out / 'big-small-red.png')

Image.new('RGB', (16, 16), (255, 0, 0)).save(out / 'tiny-red.png')

frames = [Image.new('RGB', (300, 200), c) for c in [(200, 200, 200), (255, 0, 0)]]
frames[0].save(out / 'anim.gif', save_all=True, append_images=frames[1:], duration=200, loop=0)
with wave.open(str(out / 'tone.wav'), 'wb') as audio:
    audio.setparams((1, 1, 8000, 0, 'NONE', 'not compressed'))
    audio.writeframes(bytes([110] * 20 + [146] * 20) * 6000)
print('fixtures ok')
