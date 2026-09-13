"""
Hand-authored Lottie scenes for WIBEZ.

Three animations, each with a job. Nothing decorative: the design rule here is
that motion marks a moment or shows a state, and anything that does neither is
chrome that happens to move.

All are 240x240, transparent, and drawn in the brand pink so they sit on the
light surfaces without a plate behind them.
"""
import json, pathlib

BRAND      = [1.0, 0.239, 0.431, 1]     # #FF3D6E
BRAND_DEEP = [0.816, 0.106, 0.329, 1]   # #D01B54
WHITE      = [1, 1, 1, 1]
FR = 60
SIZE = 240
C = SIZE / 2

def ease(o_x=0.33, o_y=0.0, i_x=0.15, i_y=1.0):
    """Standard out-ease: leaves fast, settles slow."""
    return {"o": {"x": [o_x], "y": [o_y]}, "i": {"x": [i_x], "y": [i_y]}}

def kf(frames):
    """frames: [(t, [values], easing|None)] -> Lottie keyframe list."""
    out = []
    for t, v, e in frames:
        k = {"t": t, "s": v}
        if e:
            k.update(e)
        out.append(k)
    return out

def transform(pos=None, scale=None, opacity=None, anchor=(0, 0), rotation=0):
    return {
        "ty": "tr",
        "p": {"a": 0, "k": list(pos or (0, 0))},
        "a": {"a": 0, "k": list(anchor)},
        "s": scale if isinstance(scale, dict) else {"a": 0, "k": list(scale or (100, 100))},
        "r": {"a": 0, "k": rotation},
        "o": opacity if isinstance(opacity, dict) else {"a": 0, "k": opacity if opacity is not None else 100},
    }

def layer(name, shapes, ind, op, ip=0, pos=(C, C), scale=None, opacity=None):
    return {
        "ddd": 0, "ind": ind, "ty": 4, "nm": name, "sr": 1, "ao": 0, "bm": 0,
        "ks": {
            "o": opacity if isinstance(opacity, dict) else {"a": 0, "k": 100},
            "r": {"a": 0, "k": 0},
            "p": {"a": 0, "k": [pos[0], pos[1], 0]},
            "a": {"a": 0, "k": [0, 0, 0]},
            "s": scale if isinstance(scale, dict) else {"a": 0, "k": [100, 100, 100]},
        },
        "shapes": shapes, "ip": ip, "op": op, "st": 0,
    }

def ellipse(size, fill=None, stroke=None, width=8):
    it = [{"ty": "el", "p": {"a": 0, "k": [0, 0]}, "s": {"a": 0, "k": [size, size]}, "d": 1}]
    if fill:
        it.append({"ty": "fl", "c": {"a": 0, "k": fill}, "o": {"a": 0, "k": 100}, "r": 1})
    if stroke:
        it.append({"ty": "st", "c": {"a": 0, "k": stroke}, "o": {"a": 0, "k": 100},
                   "w": {"a": 0, "k": width}, "lc": 2, "lj": 2})
    return it

def scene(name, op, layers):
    return {
        "v": "5.7.4", "fr": FR, "ip": 0, "op": op, "w": SIZE, "h": SIZE,
        "nm": name, "ddd": 0, "assets": [], "layers": layers,
    }

out = pathlib.Path(__file__).parent

# ── booked ───────────────────────────────────────────────────────────────────
# The one moment in the product worth marking: a request became a real booking.
# A disc lands, a tick draws inside it, and a single ring leaves. Plays once.
OP = 84

check_path = {
    "i": [[0, 0], [0, 0], [0, 0]],
    "o": [[0, 0], [0, 0], [0, 0]],
    "v": [[-28, 2], [-9, 21], [29, -19]],
    "c": False,
}

booked = scene("booked", OP, [
    # The tick, drawn on after the disc has landed.
    layer("tick", [{
        "ty": "gr", "nm": "tick", "it": [
            {"ty": "sh", "ind": 0, "ks": {"a": 0, "k": check_path}},
            {"ty": "st", "c": {"a": 0, "k": WHITE}, "o": {"a": 0, "k": 100},
             "w": {"a": 0, "k": 13}, "lc": 2, "lj": 2},
            {"ty": "tm", "s": {"a": 0, "k": 0}, "o": {"a": 0, "k": 0}, "m": 1,
             "e": {"a": 1, "k": kf([
                 (12, [0], ease(0.4, 0, 0.15, 1)),
                 (36, [100], None),
             ])}},
            transform(),
        ],
    }], ind=1, op=OP),

    # The disc, arriving with a little overshoot so it lands rather than appears.
    layer("disc", [{
        "ty": "gr", "nm": "disc", "it": ellipse(112, fill=BRAND) + [transform()],
    }], ind=2, op=OP, scale={"a": 1, "k": kf([
        (0,  [0, 0, 100],     ease(0.2, 0, 0.2, 1)),
        (16, [108, 108, 100], ease(0.4, 0, 0.3, 1)),
        (26, [100, 100, 100], None),
    ])}),

    # One ring leaving. Two would be a firework; the booking is not that loud.
    layer("ring", [{
        "ty": "gr", "nm": "ring", "it": ellipse(112, stroke=BRAND, width=6) + [transform()],
    }], ind=3, op=OP,
        scale={"a": 1, "k": kf([
            (14, [90, 90, 100],   ease(0.15, 0, 0.2, 1)),
            (52, [185, 185, 100], None),
        ])},
        opacity={"a": 1, "k": kf([
            (14, [55], ease(0.5, 0, 0.5, 1)),
            (52, [0],  None),
        ])}),
])

# ── queued ───────────────────────────────────────────────────────────────────
# "A person will come back to you." The queue is a promise, so its indicator has
# to look alive rather than parked. Two rings leave a steady centre, offset so
# there is always one in flight. Loops.
OP_Q = 108

def pulse_ring(ind, offset):
    return layer(f"pulse{ind}", [{
        "ty": "gr", "nm": "ring", "it": ellipse(84, stroke=BRAND, width=7) + [transform()],
    }], ind=ind, op=OP_Q,
        scale={"a": 1, "k": kf([
            (offset,      [70, 70, 100],   ease(0.2, 0, 0.4, 1)),
            (offset + 72, [190, 190, 100], None),
        ])},
        opacity={"a": 1, "k": kf([
            (offset,      [0],  ease(0.4, 0, 0.6, 1)),
            (offset + 12, [50], ease(0.4, 0, 0.6, 1)),
            (offset + 72, [0],  None),
        ])})

queued = scene("queued", OP_Q, [
    # The centre breathes very slightly. Enough to read as waiting, not as idle.
    layer("core", [{
        "ty": "gr", "nm": "core", "it": ellipse(84, fill=BRAND) + [transform()],
    }], ind=1, op=OP_Q, scale={"a": 1, "k": kf([
        (0,   [100, 100, 100], ease(0.4, 0, 0.6, 1)),
        (54,  [112, 112, 100], ease(0.4, 0, 0.6, 1)),
        (108, [100, 100, 100], None),
    ])}),
    pulse_ring(2, 0),
    pulse_ring(3, 36),
])

# ── invite ───────────────────────────────────────────────────────────────────
# For the empty groups screen, where the only action is "create one and send the
# link". Three people arrive one after another and a link closes the loop — the
# screen's own instruction, drawn.
# Sized to fill its canvas: at 150pt the first pass rendered as three 19pt specks
# with a sixth of the loop empty, which reads as a glitch rather than as a state.
OP_I = 132
R = 58          # how far each person sits from the centre
DOT = 46        # person diameter, in canvas units

def person(ind, x, y, delay):
    return layer(f"person{ind}", [{
        "ty": "gr", "nm": "dot", "it": ellipse(DOT, fill=BRAND) + [transform()],
    }], ind=ind, op=OP_I, pos=(C + x, C + y),
        scale={"a": 1, "k": kf([
            (delay,      [0, 0, 100],     ease(0.25, 0, 0.2, 1)),
            (delay + 13, [114, 114, 100], ease(0.4, 0, 0.3, 1)),
            (delay + 21, [100, 100, 100], ease(0.4, 0, 0.6, 1)),
            (108,        [100, 100, 100], ease(0.3, 0, 0.4, 1)),
            (126,        [0, 0, 100],     None),
        ])})

invite = scene("invite", OP_I, [
    person(1, 0, -R, 0),
    person(2, round(R * 0.87), round(R * 0.5), 13),
    person(3, -round(R * 0.87), round(R * 0.5), 26),
    # The link, traced between them once the last one has landed, then released.
    layer("link", [{
        "ty": "gr", "nm": "loop", "it": ellipse(R * 2, stroke=BRAND_DEEP, width=6) + [
            {"ty": "tm", "s": {"a": 0, "k": 0}, "o": {"a": 0, "k": -90}, "m": 1,
             "e": {"a": 1, "k": kf([
                 (40,  [0],   ease(0.3, 0, 0.15, 1)),
                 (84,  [100], ease(0.4, 0, 0.6, 1)),
                 (108, [100], ease(0.3, 0, 0.4, 1)),
                 (126, [0],   None),
             ])}},
            transform(),
        ],
    }], ind=4, op=OP_I, opacity={"a": 0, "k": 65}),
])

for name, data in [("booked", booked), ("queued", queued), ("invite", invite)]:
    path = out / f"{name}.json"
    path.write_text(json.dumps(data, indent=1))
    print(f"{path}  {len(json.dumps(data))} bytes")
