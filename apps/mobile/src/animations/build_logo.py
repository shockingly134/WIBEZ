"""
The logo animation, traced from the artwork rather than redrawn by hand.

Run from the repo root:  python3 apps/mobile/src/animations/build_logo.py

Three things the source art told us, each measured rather than guessed:

  * the mark is exactly three flat colours, so the W and the shadow and the loop
    separate cleanly by nearest-colour classification;
  * the drop shadow is the W translated by (28, 14) source pixels — a 99.8%
    pixel match, so it is the same path twice and the depth beat can be exact;
  * the loop's two lobes are circles of radius 95 centred symmetrically, which
    confirmed the loop is a drawn stroke and not a geometric lemniscate.

That last fact is why the loop is a *filled outline* here and not a stroked path
that draws itself on. The real stroke is calligraphic — thin at the lobes, thick
through the crossing — and a Lottie stroke has one width. Drawing it on would
have meant flattening the stroke to a constant weight, which changes the mark.
The loop keeps its shape and gets its moment from opacity instead.

The loop is also clipped where it passes behind the W, so the loop and the W are
locked together and only ever move as one body. Animating them apart would show
the cut ends.
"""
import json
import pathlib

import numpy as np
from PIL import Image
from skimage import measure

SRC = pathlib.Path("apps/mobile/assets/brand/logo-source.png")
OUT = pathlib.Path(__file__).parent

CREAM_RGB = np.array([254, 250, 240.0])
ORANGE_RGB = np.array([238, 125, 58.0])
INK_RGB = np.array([33, 33, 33.0])

ORANGE = [0.9333, 0.4902, 0.2275, 1]
INK = [0.1294, 0.1294, 0.1294, 1]
CREAM = [0.9961, 0.9804, 0.9412, 1]

FR = 60
SIZE = 240
OP = 78                     # 1.3s — long enough to read, short enough to repeat
SHADOW_DX, SHADOW_DY = 28, 14
LOOP_SPLIT_Y = 652          # below this row the ink is the loop, above it the shadow
# Allowed deviation when reducing a traced outline, in source pixels. The loop
# gets a tighter figure because it is a ~13px stroke: the same tolerance that is
# invisible on the W's 200px-wide bowls visibly thins it.
SIMPLIFY = {"W": 1.4, "loop": 0.7}


def masks():
    im = np.asarray(Image.open(SRC).convert("RGB"), float)
    dist = lambda c: np.linalg.norm(im - c, axis=-1)
    label = np.argmin(np.dstack([dist(CREAM_RGB), dist(ORANGE_RGB), dist(INK_RGB)]), axis=-1)
    orange, ink = label == 1, label == 2
    loop = ink.copy()
    loop[:LOOP_SPLIT_Y] = False
    return orange, loop


def contours(mask, tolerance, min_points=60):
    """Traced outlines, simplified, as (N, 2) arrays of source-pixel (x, y)."""
    out = []
    for c in measure.find_contours(mask.astype(float), 0.5):
        if len(c) < min_points:
            continue                      # specks from antialiasing, not shapes
        s = measure.approximate_polygon(c, tolerance=tolerance)
        if len(s) >= 4:
            out.append(np.column_stack([s[:, 1], s[:, 0]]))
    return out


def fit_view(groups):
    """One mapping from source pixels into the 240-box, shared by every layer.

    Computed across the union of everything that will be drawn — including the
    shadow at its offset — so no layer is scaled or centred independently.
    """
    pts = np.vstack([p for g in groups for p in g])
    lo, hi = pts.min(axis=0), pts.max(axis=0)
    span = (hi - lo).max()
    scale = (SIZE * 0.86) / span
    centre = (lo + hi) / 2
    return lambda p: (p - centre) * scale


def path(points, project):
    """A closed Lottie bezier with straight segments between traced vertices."""
    v = [[round(float(x), 2), round(float(y), 2)] for x, y in project(points)]
    if v[0] == v[-1]:
        v.pop()
    zero = [[0, 0]] * len(v)
    return {"i": zero, "o": zero, "v": v, "c": True}


def ease(o_x=0.33, o_y=0.0, i_x=0.15, i_y=1.0):
    return {"o": {"x": [o_x], "y": [o_y]}, "i": {"x": [i_x], "y": [i_y]}}


def kf(frames):
    out = []
    for t, val, e in frames:
        k = {"t": t, "s": val}
        if e:
            k.update(e)
        out.append(k)
    return out


def group(name, paths, colour, project, transform):
    items = [{"ty": "sh", "ind": i, "ks": {"a": 0, "k": path(p, project)}}
             for i, p in enumerate(paths)]
    # Even-odd so a traced outline that encloses another reads as a hole rather
    # than filling over it.
    items.append({"ty": "fl", "c": {"a": 0, "k": colour}, "o": {"a": 0, "k": 100}, "r": 2})
    items.append(transform)
    return {"ty": "gr", "nm": name, "it": items}


def tr(pos=(0, 0), scale=(100, 100), opacity=100):
    return {
        "ty": "tr",
        "p": pos if isinstance(pos, dict) else {"a": 0, "k": list(pos)},
        "a": {"a": 0, "k": [0, 0]},
        "s": scale if isinstance(scale, dict) else {"a": 0, "k": list(scale)},
        "r": {"a": 0, "k": 0},
        "o": opacity if isinstance(opacity, dict) else {"a": 0, "k": opacity},
        "sk": {"a": 0, "k": 0}, "sa": {"a": 0, "k": 0},
    }


def layer(name, shapes, ind, ks):
    return {
        "ddd": 0, "ind": ind, "ty": 4, "nm": name, "sr": 1, "ao": 0, "bm": 0,
        "ks": ks, "shapes": shapes, "ip": 0, "op": OP, "st": 0,
    }


def ks(pos, scale=None, opacity=None):
    return {
        "o": opacity if isinstance(opacity, dict) else {"a": 0, "k": 100},
        "r": {"a": 0, "k": 0},
        "p": pos if isinstance(pos, dict) else {"a": 0, "k": [pos[0], pos[1], 0]},
        "a": {"a": 0, "k": [0, 0, 0]},
        "s": scale if isinstance(scale, dict) else {"a": 0, "k": [100, 100, 100]},
    }


def build(ink_colour, name):
    orange_mask, loop_mask = masks()
    w_paths = contours(orange_mask, SIMPLIFY["W"])
    loop_paths = contours(loop_mask, SIMPLIFY["loop"])
    shadow_paths = [p + np.array([SHADOW_DX, SHADOW_DY]) for p in w_paths]

    project = fit_view([w_paths, loop_paths, shadow_paths])
    C = SIZE / 2

    # ── the choreography ────────────────────────────────────────────────────
    # 1. the mark rises and settles, W and loop together as one body
    # 2. the shadow slides out from directly behind the W into its offset —
    #    the mark's own idea of depth, played out in time
    # 3. the loop fades up last, so the eye reads the W, then what completes it
    rise = {"a": 1, "k": kf([
        (0,  [C, C + 22, 0], ease(0.25, 0, 0.2, 1)),
        (24, [C, C - 3, 0],  ease(0.4, 0, 0.35, 1)),
        (38, [C, C, 0], None),
    ])}
    grow = {"a": 1, "k": kf([
        (0,  [88, 88, 100],  ease(0.25, 0, 0.2, 1)),
        (24, [102, 102, 100], ease(0.4, 0, 0.35, 1)),
        (38, [100, 100, 100], None),
    ])}
    fade_in = {"a": 1, "k": kf([
        (0,  [0], ease(0.4, 0, 0.2, 1)),
        (12, [100], None),
    ])}

    # The shadow travels from under the W out to (28, 14) in source pixels,
    # which the projection turns into the same offset in the 240-box.
    off = project(np.array([[SHADOW_DX, SHADOW_DY]])) - project(np.array([[0, 0]]))
    dx, dy = round(float(off[0][0]), 2), round(float(off[0][1]), 2)

    shadow_slide = {"a": 1, "k": kf([
        (10, [0, 0], ease(0.3, 0, 0.2, 1)),
        (32, [dx, dy], None),
    ])}
    loop_fade = {"a": 1, "k": kf([
        (20, [0], ease(0.4, 0, 0.25, 1)),
        (40, [100], None),
    ])}

    layers = [
        # Order matters: the W sits over the shadow, and both sit over the loop,
        # which is traced only where it is visible around them.
        layer("W", [group("W", w_paths, ORANGE, project, tr())],
              ind=1, ks=ks(rise, grow, fade_in)),
        layer("shadow", [group("shadow", w_paths, ink_colour, project,
                               tr(pos=shadow_slide))],
              ind=2, ks=ks(rise, grow, fade_in)),
        # No layer-level fade here: the group already carries the loop's own,
        # and two fades multiplied make a muddier curve than either alone.
        layer("loop", [group("loop", loop_paths, ink_colour, project,
                             tr(opacity=loop_fade))],
              ind=3, ks=ks(rise, grow)),
    ]

    return {
        "v": "5.7.4", "fr": FR, "ip": 0, "op": OP, "w": SIZE, "h": SIZE,
        "nm": name, "ddd": 0, "assets": [], "layers": layers,
    }


for ink, file in ((INK, "logo-light.json"), (CREAM, "logo-dark.json")):
    scene = build(ink, file.removesuffix(".json"))
    (OUT / file).write_text(json.dumps(scene, separators=(",", ":")))
    print(f"{file}: {len(scene['layers'])} layers, "
          f"{sum(len(i['ks']['k']['v']) for l in scene['layers'] for g in l['shapes'] for i in g['it'] if i['ty'] == 'sh')} vertices")
