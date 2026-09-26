"""Regenerate every logo asset from the source art.

Run from the repo root:  python3 apps/mobile/scripts/build-logo.py

Separates the flat logo art from its cream background and recolours it.

The source is three flat colours with antialiased edges between them. A naive
"make cream transparent" leaves a pale halo on every edge, so each pixel is
instead solved as `cream + alpha * (fg - cream)` for both foreground colours,
and whichever fits better wins. That recovers true alpha and a clean edge.
"""
import numpy as np
from PIL import Image

SRC = "apps/mobile/assets/brand/logo-source.png"
CREAM  = np.array([254, 250, 240], float)
ORANGE = np.array([238, 125,  58], float)
INK    = np.array([ 33,  33,  33], float)

im = np.asarray(Image.open(SRC).convert("RGB"), float)
h, w, _ = im.shape
d = im - CREAM

def solve(fg):
    v = fg - CREAM
    a = np.clip((d @ v) / (v @ v), 0, 1)
    resid = np.linalg.norm(CREAM + a[..., None] * v - im, axis=-1)
    return a, resid

a_o, r_o = solve(ORANGE)
a_i, r_i = solve(INK)
pick_ink = r_i < r_o
alpha = np.where(pick_ink, a_i, a_o)

# Interior pixels sitting on the orange/ink boundary are opaque but are neither
# flat colour. Their mix ratio is recovered so the boundary stays smooth.
opaque = alpha > 0.95
vo = ORANGE - INK
mix = np.clip(((im - INK) @ vo) / (vo @ vo), 0, 1)   # 1 = orange, 0 = ink

def build(ink_rgb, bg=None, pad=0.0):
    ink = np.array(ink_rgb, float)
    flat = np.where(pick_ink[..., None], ink, ORANGE)
    blended = mix[..., None] * ORANGE + (1 - mix[..., None]) * ink
    rgb = np.where(opaque[..., None], blended, flat)
    out = np.dstack([rgb, alpha * 255]).astype(np.uint8)
    img = Image.fromarray(out, "RGBA")
    if pad:
        side = int(max(img.size) / (1 - 2 * pad))
        canvas = Image.new("RGBA", (side, side), (0, 0, 0, 0))
        canvas.paste(img, ((side - img.width) // 2, (side - img.height) // 2), img)
        img = canvas
    if bg:
        canvas = Image.new("RGBA", img.size, tuple(bg) + (255,))
        canvas.alpha_composite(img)
        img = canvas
    return img

def square(img, size):
    """Centre on a square canvas and resize in premultiplied space.

    Resizing straight alpha lets the colour of fully transparent pixels bleed
    into the edge, which shifted the ink noticeably blue on the first attempt.
    Premultiplying first means transparent pixels contribute nothing."""
    side = max(img.size)
    canvas = Image.new("RGBA", (side, side), (0, 0, 0, 0))
    canvas.paste(img, ((side - img.width) // 2, (side - img.height) // 2), img)

    arr = np.asarray(canvas, float)
    a = arr[..., 3:4] / 255.0
    pre = np.dstack([arr[..., :3] * a, arr[..., 3]])
    small = np.asarray(
        Image.fromarray(pre.astype(np.uint8), "RGBA").resize((size, size), Image.LANCZOS),
        float,
    )
    sa = np.clip(small[..., 3:4] / 255.0, 1e-6, 1)
    rgb = np.clip(small[..., :3] / sa, 0, 255)
    return Image.fromarray(
        np.dstack([rgb, np.clip(small[..., 3], 0, 255)]).astype(np.uint8), "RGBA")

CREAM_BG = [254, 250, 240]
DARK_BG  = [11, 11, 14]
INK_DARK = [254, 250, 240]      # the shadow and loop go cream on dark

A = "apps/mobile/assets"

def trim(img):
    """Crop to the art's own bounding box.

    The source has a wide cream margin. Kept, a 34px header mark spends most of
    its pixels on nothing and the loop under the W turns to mush — so the
    in-app marks are trimmed and the icons keep their padding deliberately."""
    box = img.getchannel("A").getbbox()
    return img.crop(box)

# In-app marks: transparent, trimmed, one per palette.
square(trim(build(INK)),      512).save(f"{A}/brand/logo-light.png")
square(trim(build(INK_DARK)), 512).save(f"{A}/brand/logo-dark.png")

# iOS/store icon — must be opaque, so the background is baked in.
square(build(INK,      bg=CREAM_BG, pad=0.13), 1024).convert("RGB").save(f"{A}/icon.png")
square(build(INK_DARK, bg=DARK_BG,  pad=0.13), 1024).convert("RGB").save(f"{A}/icon-dark.png")

# Android adaptive: transparent foreground, generous padding for the mask.
square(build(INK, pad=0.26), 1024).save(f"{A}/adaptive-icon.png")
square(build(INK_DARK, pad=0.26), 1024).save(f"{A}/adaptive-icon-dark.png")

square(trim(build(INK)),      512).save(f"{A}/splash-icon.png")
square(trim(build(INK_DARK)), 512).save(f"{A}/splash-icon-dark.png")
square(build(INK, bg=CREAM_BG), 48).convert("RGB").save(f"{A}/favicon.png")

print("written")
