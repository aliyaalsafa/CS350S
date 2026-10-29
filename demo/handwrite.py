"""Write the page's headings in synthesized handwriting, after agniv.me/20th-birthday.

Every element in index.html with a data-hw attribute gets its text sampled as pen strokes
by the Graves-style handwriting RNN from
https://github.com/X-rayLaser/pytorch-handwriting-synthesis-toolkit, then drawn as a
felt-tip SVG in hw/. The "handwriting" toggle on the page swaps them in.

Sampling is slow, so strokes are cached in hw/strokes.json and only new or changed text
is sampled. From the repo root (setup in demo/README.md):

    .venv/bin/python demo/handwrite.py                       # sample anything missing
    .venv/bin/python demo/handwrite.py --reroll "how it works"   # resample one phrase
"""
import argparse
import hashlib
import json
import math
import random
import re
import sys
from pathlib import Path

HERE = Path(__file__).parent
ROOT = HERE.parent
OUT = HERE / "hw"
CACHE = OUT / "strokes.json"
TOOLKIT = ROOT / ".cache" / "hw-toolkit"
INKS = {"": "#343b35", "cardinal": "#8c1515"}
MAX_CHARS = 18
XH = 10.0  # x-height in SVG units


def phrases(text):
    """Split into chunks short enough for the model, folding short stragglers back in."""
    out, cur = [], ""
    for word in text.split():
        if cur and len(cur) + 1 + len(word) > MAX_CHARS:
            out.append(cur)
            cur = word
        else:
            cur = f"{cur} {word}".strip()
    out.append(cur)
    if len(out) > 1 and len(out[-1]) < 6:
        out[-2] += " " + out.pop()
    return out


def key(text):
    return hashlib.sha1(text.encode()).hexdigest()[:10]


def sample(torch, synth, text, seed):
    """Pen strokes for text, each a list of (x, y) in model units with y down."""
    torch.manual_seed(seed)
    with torch.no_grad():
        seq = synth.model.sample_means(context=synth._encode_text(text + "  "), steps=1500, stochastic=True)
    strokes, cur, x, y = [], [], 0.0, 0.0
    for dx, dy, eos in synth._undo_normalization(seq).numpy():
        x, y = x + float(dx), y + float(dy)
        cur.append((round(x, 1), round(y, 1)))
        if eos > 0.5:
            strokes.append(cur)
            cur = []
    return strokes + ([cur] if cur else [])


def clean(strokes):
    """Drop the stray pen-down blip the model leaves after the last letter."""
    strokes = [s for s in strokes if s]
    while len(strokes) > 1 and len(strokes[-1]) <= 3:
        if min(p[0] for p in strokes[-1]) > max(p[0] for s in strokes[:-1] for p in s) - 2:
            strokes = strokes[:-1]
        else:
            break
    return strokes


def metrics(strokes):
    ys = sorted(p[1] for s in strokes for p in s)
    xs = [p[0] for s in strokes for p in s]
    base, top = ys[int(len(ys) * .8)], ys[int(len(ys) * .22)]
    return min(xs), max(xs), ys[0], ys[-1], base, max(base - top, 1e-3)


def score(strokes, text):
    """Lower is more legible: about 1.1 x-heights per character, not too tall."""
    x0, x1, y0, y1, _, xh = metrics(strokes)
    per_char = (x1 - x0) / xh / max(len(text), 1)
    return abs(math.log(max(per_char, 1e-3) / 1.1)) + .3 * max(0, (y1 - y0) / xh - 3.6)


def to_svg(strokes, ink, seed):
    """Normalize to XH x-height on a y=0 baseline. Returns (svg, w, h, below baseline)."""
    rng = random.Random(seed)
    x0, _, _, _, base, xh = metrics(strokes)
    k, angle = XH / xh, math.radians(rng.uniform(-1.6, 1.6))
    ca, sa = math.cos(angle), math.sin(angle)
    strokes = [[((x - x0) * k * ca - (y - base) * k * sa, (x - x0) * k * sa + (y - base) * k * ca) for x, y in s]
               for s in strokes]
    xs = [p[0] for s in strokes for p in s]
    ys = [p[1] for s in strokes for p in s]
    minx, maxx, miny, maxy = min(xs) - 3, max(xs) + 3, min(ys) - 3, max(ys) + 3
    w, h = maxx - minx, maxy - miny

    def d(s):
        pts = [(x - minx, y - miny) for x, y in s]
        if len(pts) == 1:
            pts.append((pts[0][0] + .3, pts[0][1] + .3))
        out = f"M{pts[0][0]:.1f} {pts[0][1]:.1f}"
        for i in range(1, len(pts) - 1):  # midpoint quadratic smoothing
            mx, my = (pts[i][0] + pts[i + 1][0]) / 2, (pts[i][1] + pts[i + 1][1]) / 2
            out += f"Q{pts[i][0]:.1f} {pts[i][1]:.1f} {mx:.1f} {my:.1f}"
        return out + f"L{pts[-1][0]:.1f} {pts[-1][1]:.1f}"

    paths = "".join(f'<path d="{d(s)}"/>' for s in strokes)
    svg = (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {w:.1f} {h:.1f}">'
           f'<filter id="f" filterUnits="userSpaceOnUse" x="0" y="0" width="{w:.1f}" height="{h:.1f}">'
           f'<feTurbulence type="fractalNoise" baseFrequency=".9" numOctaves="2" seed="{seed % 50}"/>'
           f'<feDisplacementMap in="SourceGraphic" scale="1.1"/></filter>'
           f'<defs><g id="i">{paths}</g></defs>'
           f'<g filter="url(#f)" fill="none" stroke-linecap="round" stroke-linejoin="round">'
           f'<use href="#i" stroke="{ink}" stroke-opacity=".14" stroke-width="3.1"/>'
           f'<use href="#i" stroke="{ink}" stroke-opacity=".93" stroke-width="2.05"/></g></svg>')
    return svg, w, h, maxy


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--reroll", nargs="*", default=[], help="phrases to resample")
    parser.add_argument("--tries", type=int, default=3)
    parser.add_argument("--bias", type=float, default=.55)
    args = parser.parse_args()

    page = (HERE / "index.html").read_text()
    texts = {m.group(2).strip(): m.group(1) for m in re.finditer(r'data-hw="([^"]*)"[^>]*>([^<]+)<', page)}
    OUT.mkdir(exist_ok=True)
    cache = json.loads(CACHE.read_text()) if CACHE.exists() else {}
    chunks = {c for text in texts for c in phrases(text)}
    need = [c for c in sorted(chunks) if key(c) not in cache or c in args.reroll]
    if need:
        sys.path.insert(0, str(TOOLKIT))
        import torch
        from handwriting_synthesis.sampling import HandwritingSynthesizer
        synth = HandwritingSynthesizer.load(str(TOOLKIT / "checkpoints" / "Epoch_56"), torch.device("cpu"), args.bias)
        for chunk in need:
            first = int(key(chunk), 16) % 100_000 + cache.get(key(chunk), {}).get("seed", -1) + 1
            tries = [(s, sample(torch, synth, chunk, s)) for s in range(first, first + args.tries)]
            best = min(tries, key=lambda t: score(clean(t[1]), chunk))
            cache[key(chunk)] = {"text": chunk, "seed": best[0], "strokes": best[1]}
            print(f"sampled {chunk!r}", flush=True)
            CACHE.write_text(json.dumps(cache))

    for old in OUT.glob("*.svg"):
        old.unlink()
    manifest = {}
    for text, ink in texts.items():
        manifest[text] = []
        for chunk in phrases(text):
            entry = cache[key(chunk)]
            svg, w, h, below = to_svg(clean(entry["strokes"]), INKS.get(ink, ink), entry["seed"])
            name = f"{key(chunk + ink)}.svg"
            (OUT / name).write_text(svg)
            manifest[text].append({"src": f"hw/{name}", "w": round(w / XH, 3), "h": round(h / XH, 3),
                                   "below": round(below / XH, 3)})
    (OUT / "manifest.json").write_text(json.dumps(manifest, indent=1))
    print(f"wrote {len(manifest)} headings to {OUT}")


if __name__ == "__main__":
    main()
