"""Build the inlined IMAGER_TEXTURES bundle for the deep-space imager scale (L0-I).

Source images live in .work/tex-src (downloaded once, git-ignored).
Output: .work/imager-textures.json -> base64 WebP data URIs keyed by texture id.

WebP is used instead of JPEG: same visual quality at roughly half the bytes, and it
is supported by every browser that can run this WebGL2 app (Chrome 32+, Safari 14+,
Android WebView 4.4+).

Run:  python .work/build-imager-textures.py
"""
from pathlib import Path
import base64
import io
import json
import sys

from PIL import Image

WORK = Path(__file__).resolve().parent
SRC = WORK / 'tex-src'
OUT = WORK / 'imager-textures.json'

# id -> (source file, target width, webp quality)
RECIPES = {
    'imager_earth_day':    ('earth-blue-marble.jpg', 4096, 80),
    'imager_earth_night':  ('8k_earth_nightmap.jpg', 2048, 76),
    'imager_earth_clouds': ('8k_earth_clouds.jpg',   2048, 72),
    'imager_moon':         ('8k_moon.jpg',           3072, 74),
    'imager_mars':         ('8k_mars.jpg',           3072, 76),
}


def build():
    bundle = {}
    total = 0
    for key, (name, width, quality) in RECIPES.items():
        src = SRC / name
        if not src.exists():
            print(f'!! missing source {src}', file=sys.stderr)
            return 1
        im = Image.open(src).convert('RGB')
        height = round(width * im.height / im.width)
        if im.width != width:
            im = im.resize((width, height), Image.LANCZOS)
        buf = io.BytesIO()
        im.save(buf, format='WEBP', quality=quality, method=6)
        raw = buf.getvalue()
        total += len(raw)
        bundle[key] = 'data:image/webp;base64,' + base64.b64encode(raw).decode('ascii')
        print(f'{key:22s} {im.width}x{im.height}  {len(raw)/1024:7.1f} KB')

    OUT.write_text(json.dumps(bundle, separators=(',', ':')), encoding='utf-8')
    print(f'{"TOTAL":22s} {"":11s}  {total/1024/1024:7.2f} MB  -> {OUT.name} ({OUT.stat().st_size/1024/1024:.2f} MB)')
    return 0


if __name__ == '__main__':
    raise SystemExit(build())
