"""Build transparent rounded-W states and voice ribbons for Skottie and native Lottie.
Optional argument: official player's public/projects/wibez-assistant directory.
Audio amplitude is applied at runtime; scenes supply the fluid motion.
"""
import json
import math
import pathlib
import sys
OUT = pathlib.Path(__file__).parent
FRAMES = 120
TIMES = list(range(0, FRAMES + 1, 10))
def value(k):
    return {"a": 0, "k": k}
def animate(samples):
    return {"a": 1, "k": [{"t": t, "s": s, "o": {"x": [.33], "y": [0]}, "i": {"x": [.67], "y": [1]}} for t, s in samples]}
def transform(opacity=100):
    return {"o": value(opacity), "r": value(0), "p": value([200, 200, 0]), "a": value([0, 0, 0]), "s": value([100, 100, 100])}
def layer(name, shapes, opacity=100):
    return {"ddd": 0, "ind": 1, "ty": 4, "nm": name, "sr": 1, "ks": transform(opacity), "shapes": shapes, "ip": 0, "op": FRAMES, "st": 0, "bm": 0}
def path(points, closed=False):
    ins, outs = [], []
    for i, _ in enumerate(points):
        prev = points[(i-1) % len(points)] if closed else points[max(0, i-1)]
        nxt = points[(i+1) % len(points)] if closed else points[min(len(points)-1, i+1)]
        tangent = [(nxt[0]-prev[0])/6, (nxt[1]-prev[1])/6]
        ins.append([-v for v in tangent]); outs.append(tangent)
    return {"v": points, "i": ins, "o": outs, "c": closed}
def gradient(stops):
    return {"ty": "gf", "o": value(100), "r": 1, "t": 2, "s": value([-55, -72]), "e": value([100, 100]), "g": {"p": len(stops), "k": value([v for stop in stops for v in stop])}, "h": value(0), "a": value(0)}
def fill(rgb):
    return {"ty": "fl", "c": value([*rgb, 1]), "o": value(100), "r": 1}
def rounded_w():
    # Cubic outline approved in the rounded-W preview. Explicit handles keep
    # the two deep cutouts smooth without Catmull-Rom overshoot.
    vertices = [[155, 65]]
    incoming = [[0, 0]]
    outgoing = [[0, 0]]
    curves = [
        [102,85,67,131,66,185], [64,245,112,290,181,296],
        [190,297,196,284,201,278], [204,274,208,287,215,292],
        [282,285,329,242,334,187], [340,123,294,76,236,60],
        [229,84,243,111,255,143], [267,175,269,202,257,219],
        [247,232,232,217,228,195], [223,169,230,141,219,125],
        [209,110,183,119,169,132], [149,151,150,183,155,209],
        [159,230,166,245,160,243], [137,220,130,195,132,172],
        [134,142,146,116,153,94], [156,83,158,74,155,65],
    ]
    for x1,y1,x2,y2,x,y in curves:
        previous = vertices[-1]
        outgoing[-1] = [x1-previous[0], y1-previous[1]]
        vertices.append([x,y]); incoming.append([x2-x,y2-y]); outgoing.append([0,0])
    incoming[0] = incoming.pop(); vertices.pop(); outgoing.pop()
    return {"v": [[x-200,y-178] for x,y in vertices], "i": incoming, "o": outgoing, "c": True}

def build(state):
    energy = {"ready": .22, "thinking": .7, "speaking": 1, "listening": .6}[state]
    contour = [(f, [rounded_w()]) for f in TIMES]
    core = layer("Liquid blue body", [{"ty": "sh", "ks": animate(contour)}, gradient([[0, .14, .85, 1], [.28, .12, .48, .96], [.7, .35, .14, .78], [1, .025, .07, .22]])])
    core["shapes"][1]["s"] = animate([(f, [-50+math.sin(f/FRAMES*math.tau)*25, -68+math.cos(f/FRAMES*math.tau)*18]) for f in TIMES])
    currents = []
    for n, color in enumerate([[.26, .84, 1], [.36, .3, .96], [.55, .77, 1]]):
        samples = []
        for f in TIMES:
            phase = f/FRAMES*math.tau
            points = [[-155+k*310/16, 12+n*26+math.sin(k/16*math.tau+phase+n)*(.6+energy)*30] for k in range(17)]
            points += [[155, 170], [-155, 170]]
            samples.append((f, [path(points, True)]))
        current = layer(f"Inner liquid {n+1}", [{"ty": "sh", "ks": animate(samples)}, fill(color)], 26 if n != 2 else 14)
        current["hasMask"] = True
        current["masksProperties"] = [{"inv": False, "mode": "a", "pt": animate(contour), "o": value(100), "x": value(0)}]
        currents.append(current)
    highlight = layer("Reflected light on W", [
        {"ty": "sh", "ks": value(path([[-55,-99],[-91,-75],[-117,-40],[-122,-14]]))},
        {"ty": "st", "c": value([.57,.94,1,1]), "o": value(55), "w": value(1.4), "lc": 2, "lj": 2}
    ])
    halos = []
    for n in range(3):
        halo = layer(f"W silhouette halo {n+1}", [{"ty": "sh", "ks": value(rounded_w())}, fill([.12,.32,.9])], 4-n)
        halo["ks"]["s"] = animate([(f, [104+n*4+math.sin(f/FRAMES*math.tau)*energy*2]*2+[100]) for f in TIMES])
        halos.append(halo)
    layers = [highlight, *reversed(currents), core, *halos]
    for index, item in enumerate(layers): item["ind"] = index+1
    return {"v": "5.12.2", "fr": 30, "ip": 0, "op": FRAMES, "w": 400, "h": 400, "nm": f"WIBEZ liquid assistant - {state}", "ddd": 0, "assets": [], "layers": layers}
def build_waves():
    ribbons = []
    for n in range(18):
        samples = []
        for f in TIMES:
            phase = (f % FRAMES)/FRAMES*math.tau
            points = []
            for k in range(33):
                x = k/32
                envelope = math.sin(math.pi*x)**.85
                y = envelope*(28*math.sin(x*math.tau+phase+n*.115)
                              + 10*math.sin(x*math.tau*2-phase+n*.17))
                points.append([round(-180+x*360,3),round(y,3)])
            samples.append((f,[path(points)]))
        ribbon = layer(f"Voice ribbon {n+1}", [
            {"ty":"sh", "ks":animate(samples)},
            {"ty":"st", "c":value([.12+n*.009,.55+n*.018,1,1]),
             "o":value(35+35*math.sin(n/17*math.pi)), "w":value(.9), "lc":2,"lj":2}
        ])
        ribbon["ind"] = n+1
        ribbons.append(ribbon)
    return {"v":"5.12.2","fr":30,"ip":0,"op":FRAMES,"w":400,"h":400,
            "nm":"WIBEZ voice ribbons","ddd":0,"assets":[],"layers":ribbons}

scenes = [(f"assistant-{state}",build(state)) for state in ["ready","thinking","speaking","listening"]]
scenes.append(("assistant-waves",build_waves()))
for i,(name,scene) in enumerate(scenes,1):
    (OUT/f"{name}.json").write_text(json.dumps(scene,separators=(",",":")))
    if len(sys.argv)>1:
        target=pathlib.Path(sys.argv[1])/f"scene-{i}"
        target.mkdir(parents=True,exist_ok=True)
        current=target/"lottie.json"
        if current.exists(): json.loads(current.read_text())
        current.write_text(json.dumps(scene,separators=(",",":")))
