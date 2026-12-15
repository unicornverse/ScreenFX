"""Screenick: build the Ghost effect's runtime images.

Converts the source art in tools/store/art/ghost/ (PNG, generated with
ChatGPT) into the WebP files fx/ghost.js loads from fx/ghost/:

    ghost-face-1.png  -> fx/ghost/face-1.webp   main lunge face, 3:2
    ghost-face-2.png  -> fx/ghost/face-2.webp   variant: hand reaching at the lens
    ghost-figure.png  -> fx/ghost/figure.webp   distant figure, 2:3, build-up glimpse
    ghost-hands.png   -> fx/ghost/hands.webp    hands and faces on frosted glass,
                                                opaque, the optional second beat
    rush-1.png        -> fx/ghost/rush-1.webp   the rush, 3:2, one dark corridor:
    rush-2.png        -> fx/ghost/rush-2.webp   far / halfway / at the lens
    rush-3.png        -> fx/ghost/rush-3.webp   (optional: skipped when missing,
                                                the effect then builds the rush
                                                from figure.webp)

Keeps the 1536 px long side (the effect is grainy and blurred on purpose, so
more is wasted bytes) at WebP quality 82. Keep the folder under ~1.5 MB.

    python tools/make-ghost-assets.py

If you change the framing of a face or a rush frame, update its focus point
in ASSETS in fx/ghost.js (the point the zoom anchors on, as a fraction of
the image). New rush frames must also be listed in ASSETS.rush.
"""
from pathlib import Path

from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
SRC = ROOT / 'tools' / 'store' / 'art' / 'ghost'
OUT = ROOT / 'fx' / 'ghost'
LONG_SIDE = 1536
QUALITY = 82

FILES = {
    'ghost-face-1.png': 'face-1.webp',
    'ghost-face-2.png': 'face-2.webp',
    'ghost-figure.png': 'figure.webp',
    'ghost-hands.png': 'hands.webp',
}
OPTIONAL = {
    'rush-1.png': 'rush-1.webp',
    'rush-2.png': 'rush-2.webp',
    'rush-3.png': 'rush-3.webp',
}


def main():
    OUT.mkdir(parents=True, exist_ok=True)
    total = 0
    jobs = dict(FILES)
    jobs.update({k: v for k, v in OPTIONAL.items() if (SRC / k).exists()})
    for src, dst in jobs.items():
        im = Image.open(SRC / src).convert('RGB')
        k = LONG_SIDE / max(im.size)
        if k < 1:
            im = im.resize((round(im.width * k), round(im.height * k)), Image.LANCZOS)
        path = OUT / dst
        im.save(path, 'WEBP', quality=QUALITY, method=6)
        size = path.stat().st_size
        total += size
        print(f'wrote {path}  {im.width}x{im.height}  {size // 1024} KB')
    print(f'total {total // 1024} KB')


if __name__ == '__main__':
    main()
