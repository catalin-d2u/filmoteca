"""Cuts the picture avatars (2026-12-19) out of the user's sheets into 480 x 480 squares: the animal fills 86 % of the
side, centred, so ears and blankets are not cut. The background (dark blue) is taken from the sheet's corner.
  python3 tools/avatars/crop-avatars.py Filmoteca_Avatars.png webos/app/img/av            (4 x 3 sheet, the 12 in order)
  python3 tools/avatars/crop-avatars.py Iarna.png webos/app/img/av --winter                (the same sheet, winter versions)
  python3 tools/avatars/crop-avatars.py pisica-iarna.png webos/app/img/av --winter --only cozy-cat   (one picture)
Writes <out>/<id>.jpg (winter: <id>-winter.jpg; add the id to WINTER in core/src/avatars.js and the iOS Avatars).
Then node tools/make-avatars.js copies them into the iPhone/iPad assets."""
import sys
from PIL import Image
import numpy as np
IDS = ['cozy-cat', 'cozy-fox', 'cozy-bear', 'cozy-panda', 'cozy-bunny', 'cozy-owl', 'cozy-penguin', 'cozy-raccoon',
       'cozy-corgi', 'cozy-redpanda', 'cozy-shiba', 'cozy-hamster']
args = sys.argv[1:]
src, out = Image.open(args[0]).convert('RGB'), args[1]
winter = '--winter' in args
only = args[args.index('--only') + 1] if '--only' in args else None
cols, rows, ids = (1, 1, [only]) if only else (4, 3, IDS)
a = np.asarray(src).astype(int); bg = a[4, 4]
cw, ch = src.width // cols, src.height // rows
for i, id in enumerate(ids):
    x0, y0 = (i % cols) * cw, (i // cols) * ch
    cell = a[y0:y0 + ch, x0:x0 + cw]
    m = np.abs(cell - bg).sum(axis=2) > 60
    ys, xs = np.where(m.sum(axis=1) > cw * 0.02)[0], np.where(m.sum(axis=0) > ch * 0.02)[0]   # a few stray pixels do not count
    t, b, l, r = ys.min(), ys.max(), xs.min(), xs.max()
    side = max(b - t, r - l) / 0.86
    cx, cy = (l + r) / 2, (t + b) / 2
    box = tuple(int(round(v)) for v in (x0 + cx - side / 2, y0 + cy - side / 2, x0 + cx + side / 2, y0 + cy + side / 2))
    im = Image.new('RGB', (box[2] - box[0], box[3] - box[1]), tuple(int(v) for v in bg))   # past the sheet's edge: its background
    im.paste(src.crop((max(0, box[0]), max(0, box[1]), min(src.width, box[2]), min(src.height, box[3]))), (max(0, -box[0]), max(0, -box[1])))
    # the dark blue of every picture the same (#121A3A), so the squares match whatever sheet they came from
    arr = np.asarray(im).astype(int); d = np.array([18, 26, 58]) - bg
    near = (np.abs(arr - bg).sum(axis=2) < 30)[..., None]
    im = Image.fromarray(np.clip(np.where(near, arr + d, arr), 0, 255).astype('uint8')).resize((480, 480), Image.LANCZOS)
    name = id + ('-winter' if winter else '')
    im.save(f'{out}/{name}.jpg', quality=90, optimize=True)
    print(name, (l, t, r, b), int(side))
