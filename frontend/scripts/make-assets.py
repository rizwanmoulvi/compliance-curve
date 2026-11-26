#!/usr/bin/env python3
"""Generates the frontier theme's SVG artwork into src/assets/.

Everything is drawn from the theme palette so the art sits on the page like part of the print.
Run: python3 scripts/make-assets.py
"""
import math
import random
from pathlib import Path

OUT = Path(__file__).resolve().parent.parent / "src" / "assets"
OUT.mkdir(parents=True, exist_ok=True)

DUST = "#d7b98b"
DUST_DEEP = "#c9a674"
MESA_FAR = "#c4a06c"
MESA_MID = "#a98155"
PAPER = "#f4e6c6"
SADDLE = "#3b2517"
INK = "#24170f"
BRASS = "#c8973a"
BRASS_LIGHT = "#e6bd63"
OXBLOOD = "#8e2a1b"


def svg(w, h, body, extra=""):
    return f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {w} {h}" {extra}>{body}</svg>\n'


def write(name, content):
    (OUT / name).write_text(content)
    print("wrote", name, len(content), "bytes")


def star_path(cx, cy, r_out, r_in, rot=-90):
    pts = []
    for i in range(10):
        r = r_out if i % 2 == 0 else r_in
        a = math.radians(rot + i * 36)
        pts.append(f"{cx + r * math.cos(a):.1f},{cy + r * math.sin(a):.1f}")
    return "M" + " L".join(pts) + " Z"


# ---------------------------------------------------------------- desert horizon

def saguaro(x, base, h, s=1.0, arms=((0.45, -1, 0.3), (0.3, 1, 0.38))):
    """Saguaro silhouette: rounded trunk with up-turned arms. arms = (height frac, side, length frac)."""
    w = 16 * s
    parts = [f'<rect x="{x - w / 2:.1f}" y="{base - h:.1f}" width="{w:.1f}" height="{h + 4:.1f}" rx="{w / 2:.1f}"/>']
    for frac, side, ln in arms:
        ay = base - h * frac
        reach = 20 * s
        aw = 12 * s
        ax = x + side * (w / 2 + reach - aw / 2)
        # elbow (horizontal, from the trunk's centre to the arm) then upright
        left, right = (ax - aw / 2, x) if side < 0 else (x, ax + aw / 2)
        parts.append(f'<rect x="{left:.1f}" y="{ay - aw / 2:.1f}" width="{right - left:.1f}" height="{aw:.1f}" rx="{aw / 2:.1f}"/>')
        parts.append(f'<rect x="{ax - aw / 2:.1f}" y="{ay - h * ln:.1f}" width="{aw:.1f}" height="{h * ln:.1f}" rx="{aw / 2:.1f}"/>')
    return "".join(parts)


def town(x0, base):
    """A small frontier town: false-front stores, the sheriff's office, a church and a water tower."""
    p = []
    lit = []

    def false_front(x, w, h, top="flat"):
        y = base - h
        if top == "step":
            d = f"M{x},{base} V{y + 10} H{x + 6} V{y} H{x + w - 6} V{y + 10} H{x + w} V{base} Z"
        elif top == "peak":
            d = f"M{x},{base} V{y + 12} L{x + w / 2},{y} L{x + w},{y + 12} V{base} Z"
        else:
            d = f"M{x},{base} V{y} H{x + w} V{base} Z"
        p.append(f'<path d="{d}"/>')

    # general store
    false_front(x0, 54, 46, "step")
    lit += [(x0 + 10, base - 30, 10, 12), (x0 + 34, base - 30, 10, 12)]
    # porch roof
    p.append(f'<rect x="{x0 - 4}" y="{base - 16}" width="62" height="3"/>')
    # saloon (taller)
    false_front(x0 + 60, 66, 62, "step")
    lit += [(x0 + 70, base - 48, 12, 14), (x0 + 104, base - 48, 12, 14)]
    p.append(f'<rect x="{x0 + 56}" y="{base - 20}" width="74" height="3"/>')
    # sheriff's office with a brass star on the facade
    false_front(x0 + 134, 58, 52, "flat")
    p.append(f'<rect x="{x0 + 130}" y="{base - 54}" width="66" height="4"/>')
    lit.append((x0 + 146, base - 28, 9, 12))
    lit.append((x0 + 168, base - 28, 9, 12))
    star = f'<path d="{star_path(x0 + 163, base - 40, 7, 3)}" fill="{BRASS_LIGHT}"/>'
    # church
    cx = x0 + 214
    p.append(f'<path d="M{cx},{base} V{base - 38} L{cx + 22},{base - 58} L{cx + 44},{base - 38} V{base} Z"/>')
    p.append(f'<rect x="{cx + 16}" y="{base - 84}" width="12" height="30"/>')
    p.append(f'<path d="M{cx + 14},{base - 84} L{cx + 22},{base - 98} L{cx + 30},{base - 84} Z"/>')
    p.append(f'<rect x="{cx + 21}" y="{base - 108}" width="2" height="12"/><rect x="{cx + 17}" y="{base - 104}" width="10" height="2"/>')
    lit.append((cx + 18, base - 30, 8, 14))
    # water tower
    wx = x0 + 280
    for lx in (wx + 4, wx + 30):
        p.append(f'<rect x="{lx}" y="{base - 50}" width="3" height="50"/>')
    p.append(f'<path d="M{wx + 5},{base - 30} L{wx + 32},{base - 8} M{wx + 32},{base - 30} L{wx + 5},{base - 8}" stroke="{SADDLE}" stroke-width="2" fill="none"/>')
    p.append(f'<rect x="{wx - 2}" y="{base - 78}" width="41" height="30" rx="3"/>')
    p.append(f'<path d="M{wx - 4},{base - 78} L{wx + 18.5},{base - 92} L{wx + 41},{base - 78} Z"/>')
    # hitching post and a barrel for scale
    p.append(f'<rect x="{x0 - 26}" y="{base - 12}" width="18" height="2.5"/><rect x="{x0 - 25}" y="{base - 12}" width="2.5" height="12"/><rect x="{x0 - 11}" y="{base - 12}" width="2.5" height="12"/>')
    windows = "".join(f'<rect x="{x}" y="{y}" width="{w}" height="{h}" fill="{BRASS_LIGHT}" opacity="0.85"/>' for x, y, w, h in lit)
    return f'<g fill="{SADDLE}">{"".join(p)}</g>{windows}{star}'


def desert():
    W, H = 1600, 260
    rnd = random.Random(7)
    body = []
    # sun and rays (woodcut sunburst)
    sx, sy = 1080, 168
    rays = []
    for i in range(24):
        a0 = math.radians(i * 15 - 3.2)
        a1 = math.radians(i * 15 + 3.2)
        R = 420
        rays.append(f"M{sx},{sy} L{sx + R * math.cos(a0):.0f},{sy + R * math.sin(a0):.0f} L{sx + R * math.cos(a1):.0f},{sy + R * math.sin(a1):.0f} Z")
    body.append(f'<defs><radialGradient id="rayfade" gradientUnits="userSpaceOnUse" cx="{sx}" cy="{sy}" r="430">'
                '<stop offset="0.15" stop-color="#f6e2b4" stop-opacity="0.75"/><stop offset="1" stop-color="#f6e2b4" stop-opacity="0"/></radialGradient></defs>')
    body.append('<defs><linearGradient id="skyfade" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="#fff" stop-opacity="0"/>'
                '<stop offset="0.45" stop-color="#fff" stop-opacity="1"/></linearGradient>'
                f'<mask id="raymask"><rect width="{W}" height="{H}" fill="url(#skyfade)"/></mask></defs>')
    body.append(f'<path d="{" ".join(rays)}" fill="url(#rayfade)" mask="url(#raymask)"/>')
    body.append(f'<circle cx="{sx}" cy="{sy}" r="74" fill="{BRASS_LIGHT}"/>')
    body.append(f'<circle cx="{sx}" cy="{sy}" r="74" fill="none" stroke="{BRASS}" stroke-width="3"/>')
    # heat bands across the sun
    for i, y in enumerate((150, 166, 182, 196)):
        body.append(f'<rect x="{sx - 90}" y="{y}" width="180" height="{3 + i}" fill="{DUST}" opacity="0.9"/>')

    # far mesas: flat tops, steep sides
    far = "M0,200 L60,200 L78,168 L210,166 L226,196 L420,198 L438,176 L470,150 L620,148 L640,178 L660,200 L900,202 L920,184 L1010,182 L1030,204 L1300,204 L1318,170 L1350,160 L1480,160 L1500,190 L1600,196 V260 H0 Z"
    body.append(f'<path d="{far}" fill="{MESA_FAR}"/>')
    # strata lines on the far mesas
    body.append(f'<path d="M84,180 H218 M478,164 H628 M1322,176 H1490" stroke="{MESA_MID}" stroke-width="2" opacity="0.6"/>')
    # mid buttes
    mid = "M0,226 L120,224 L140,200 L178,196 L196,222 L520,226 L700,222 L716,194 L740,186 L790,186 L806,214 L830,226 L1600,228 V260 H0 Z"
    body.append(f'<path d="{mid}" fill="{MESA_MID}"/>')
    # near ground
    ground = "M0,244 C200,238 380,246 600,242 C820,238 1000,246 1200,242 C1380,238 1500,244 1600,242 V260 H0 Z"
    body.append(f'<path d="{ground}" fill="{SADDLE}"/>')
    # cacti on the near ground
    cacti = [
        saguaro(120, 244, 74, 1.0),
        saguaro(300, 244, 46, 0.7, ((0.5, 1, 0.35),)),
        saguaro(560, 243, 92, 1.15, ((0.55, -1, 0.32), (0.38, 1, 0.42))),
        saguaro(905, 244, 54, 0.8, ((0.45, -1, 0.4),)),
        saguaro(1560, 243, 66, 0.9),
    ]
    body.append(f'<g fill="{SADDLE}">{"".join(cacti)}</g>')
    # scrub tufts
    tufts = []
    for x in (40, 210, 380, 470, 660, 760, 980, 1180, 1480):
        for k in range(5):
            a = math.radians(-150 + k * 30)
            tufts.append(f"M{x},{244} l{8 * math.cos(a):.1f},{8 * math.sin(a) - 2:.1f}")
    body.append(f'<path d="{" ".join(tufts)}" stroke="{SADDLE}" stroke-width="2.4" stroke-linecap="round"/>')
    # the town, standing on the right where the sun sets
    body.append(town(1190, 243))
    # a few birds
    birds = " ".join(f"M{x},{y} q6,-6 12,0 q6,-6 12,0" for x, y in ((700, 70), (730, 58), (760, 76)))
    body.append(f'<path d="{birds}" stroke="{SADDLE}" stroke-width="2" fill="none" opacity="0.6"/>')
    write("desert.svg", svg(W, H, "".join(body), 'preserveAspectRatio="xMidYMax slice"'))


# ---------------------------------------------------------------- outlaws

def hat(cx, y, w, tilt=0, fill=SADDLE, band=OXBLOOD):
    """Cattleman hat: curled brim and a pinched crown. y is the brim line."""
    hw = w / 2
    crown_w = w * 0.52
    ch = w * 0.42
    brim = (f"M{cx - hw},{y - 9} C{cx - hw * 0.55},{y + 5} {cx + hw * 0.55},{y + 5} {cx + hw},{y - 9}"
            f" C{cx + hw * 0.7},{y + 20} {cx - hw * 0.7},{y + 20} {cx - hw},{y - 9} Z")
    cw = crown_w / 2
    crown = (f"M{cx - cw},{y + 2} C{cx - cw - 2},{y - ch * 0.6} {cx - cw + 4},{y - ch} {cx - cw * 0.35},{y - ch}"
             f" Q{cx},{y - ch + 10} {cx + cw * 0.35},{y - ch} C{cx + cw - 4},{y - ch} {cx + cw + 2},{y - ch * 0.6} {cx + cw},{y + 2} Z")
    band_d = f'<path d="M{cx - cw - 1},{y - 6} C{cx - cw / 2},{y - 2} {cx + cw / 2},{y - 2} {cx + cw + 1},{y - 6} L{cx + cw + 1},{y - 13} C{cx + cw / 2},{y - 9} {cx - cw / 2},{y - 9} {cx - cw - 1},{y - 13} Z" fill="{band}"/>'
    return f'<g transform="rotate({tilt} {cx} {y})"><path d="{crown}" fill="{fill}"/>{band_d}<path d="{brim}" fill="{fill}"/></g>'


def poster_frame(inner):
    # transparent background: the poster paper is drawn by the page
    return svg(200, 180, inner)


def outlaw_bot():
    b = []
    # shoulders
    b.append(f'<path d="M30,180 C34,150 60,138 100,138 C140,138 166,150 170,180 Z" fill="{SADDLE}"/>')
    # bandolier of tokens
    b.append(f'<path d="M58,146 L140,180" stroke="{BRASS}" stroke-width="9"/>')
    for i in range(5):
        t = (i + 0.5) / 5
        x = 58 + 82 * t
        y = 146 + 34 * t
        b.append(f'<circle cx="{x:.1f}" cy="{y:.1f}" r="3" fill="{SADDLE}"/>')
    # neck
    b.append(f'<rect x="88" y="124" width="24" height="18" fill="{SADDLE}"/>')
    # boxy head
    b.append(f'<rect x="56" y="62" width="88" height="68" rx="10" fill="{SADDLE}"/>')
    # ear bolts
    b.append(f'<rect x="48" y="84" width="10" height="22" rx="3" fill="{SADDLE}"/><rect x="142" y="84" width="10" height="22" rx="3" fill="{SADDLE}"/>')
    # eye: one plain, one a rifle scope crosshair
    b.append(f'<circle cx="80" cy="92" r="9" fill="{PAPER}"/><circle cx="80" cy="92" r="4" fill="{SADDLE}"/>')
    b.append(f'<circle cx="120" cy="92" r="13" fill="{OXBLOOD}"/><circle cx="120" cy="92" r="10" fill="none" stroke="{PAPER}" stroke-width="2"/>')
    b.append(f'<path d="M120,79 V105 M107,92 H133" stroke="{PAPER}" stroke-width="2"/>')
    # grille mouth
    b.append(f'<rect x="76" y="110" width="48" height="10" rx="2" fill="{PAPER}"/>')
    b.append(f'<path d="M86,110 V120 M96,110 V120 M106,110 V120 M116,110 V120" stroke="{SADDLE}" stroke-width="2"/>')
    # antenna poking out of the hat
    b.append(f'<path d="M128,40 L142,16" stroke="{SADDLE}" stroke-width="3"/><circle cx="143" cy="14" r="5" fill="{OXBLOOD}"/>')
    b.append(hat(100, 64, 128, tilt=-6))
    write("outlaw-bot.svg", poster_frame("".join(b)))


def outlaw_whale():
    b = []
    # water line
    b.append(f'<path d="M10,160 q15,-8 30,0 t30,0 t30,0 t30,0 t30,0 t30,0" stroke="{SADDLE}" stroke-width="3" fill="none"/>')
    b.append(f'<path d="M24,174 q15,-8 30,0 t30,0 t30,0 t30,0 t30,0" stroke="{SADDLE}" stroke-width="2" fill="none" opacity="0.6"/>')
    # body: big blunt head on the left tapering to a tail on the right
    body = ("M28,118 C28,80 60,64 98,66 C134,68 150,92 160,110 C166,98 172,86 186,78"
            " C182,92 182,100 190,108 C178,108 170,114 166,126 C152,150 120,156 86,154 C50,152 28,140 28,118 Z")
    b.append(f'<path d="{body}" fill="{SADDLE}"/>')
    # belly grooves
    b.append(f'<path d="M44,134 C70,146 110,148 140,136 M50,142 C76,152 108,152 132,144" stroke="{PAPER}" stroke-width="2" fill="none" opacity="0.7"/>')
    # eye with a greedy glint and a monocle
    b.append(f'<circle cx="62" cy="108" r="7" fill="{PAPER}"/><circle cx="64" cy="108" r="3.5" fill="{SADDLE}"/>')
    b.append(f'<circle cx="62" cy="108" r="12" fill="none" stroke="{BRASS}" stroke-width="2.5"/><path d="M73,114 C78,124 76,132 70,138" stroke="{BRASS}" stroke-width="1.5" fill="none"/>')
    # smug mouth
    b.append(f'<path d="M34,124 C46,130 60,130 72,124" stroke="{PAPER}" stroke-width="2.5" fill="none" stroke-linecap="round"/>')
    # fin
    b.append(f'<path d="M92,138 C100,150 112,158 124,158 C116,150 110,142 108,134 Z" fill="{INK}"/>')
    # spout of coins
    for x, y, r in ((78, 40, 6), (66, 30, 5), (92, 28, 5), (80, 18, 4)):
        b.append(f'<circle cx="{x}" cy="{y}" r="{r}" fill="{BRASS}" stroke="{SADDLE}" stroke-width="1.5"/>')
    b.append(f'<path d="M80,64 C78,56 76,50 78,46" stroke="{SADDLE}" stroke-width="3" fill="none"/>')
    b.append(hat(104, 70, 86, tilt=8))
    write("outlaw-whale.svg", poster_frame("".join(b)))


def outlaw_bandit():
    b = []
    # shoulders with duster collar
    b.append(f'<path d="M26,180 C30,148 58,134 100,134 C142,134 170,148 174,180 Z" fill="{SADDLE}"/>')
    b.append(f'<path d="M72,136 L100,170 L128,136" stroke="{INK}" stroke-width="5" fill="none"/>')
    # loot sack over the shoulder with a coin mark
    b.append(f'<path d="M132,120 C150,108 176,116 180,140 C184,162 164,176 146,170 C128,164 122,140 132,120 Z" fill="{MESA_MID}" stroke="{SADDLE}" stroke-width="3"/>')
    b.append(f'<path d="M134,122 C140,112 148,108 156,108" stroke="{SADDLE}" stroke-width="3" fill="none"/>')
    b.append(f'<circle cx="156" cy="146" r="11" fill="{BRASS}" stroke="{SADDLE}" stroke-width="2"/><path d="{star_path(156, 146, 6, 2.6)}" fill="{SADDLE}"/>')
    # head
    b.append(f'<path d="M70,90 C70,68 84,58 100,58 C116,58 130,68 130,90 C130,112 118,132 100,132 C82,132 70,112 70,90 Z" fill="{SADDLE}"/>')
    # eyes, shifty
    b.append(f'<path d="M80,92 Q88,86 96,92 M104,92 Q112,86 120,92" stroke="{PAPER}" stroke-width="3" fill="none" stroke-linecap="round"/>')
    b.append(f'<circle cx="91" cy="91" r="2.4" fill="{PAPER}"/><circle cx="115" cy="91" r="2.4" fill="{PAPER}"/>')
    # bandana mask with knot
    b.append(f'<path d="M66,100 C80,106 120,106 134,100 L128,118 L100,142 L72,118 Z" fill="{OXBLOOD}"/>')
    for x, y in ((86, 112), (100, 110), (114, 112), (93, 122), (107, 122), (100, 132)):
        b.append(f'<circle cx="{x}" cy="{y}" r="1.8" fill="{PAPER}"/>')
    b.append(f'<path d="M134,100 L146,96 L142,106 Z" fill="{OXBLOOD}"/>')
    b.append(hat(100, 66, 120, tilt=-4))
    write("outlaw-bandit.svg", poster_frame("".join(b)))


# ---------------------------------------------------------------- tumbleweed

def tumbleweed():
    rnd = random.Random(11)
    cx, cy, R = 60, 56, 40
    strokes = []
    for _ in range(46):
        a0 = rnd.uniform(0, math.tau)
        sweep = rnd.uniform(1.2, 3.2)
        r = R * rnd.uniform(0.35, 1.0)
        ox, oy = rnd.uniform(-8, 8), rnd.uniform(-8, 8)
        x0, y0 = cx + ox + r * math.cos(a0), cy + oy + r * math.sin(a0)
        x1, y1 = cx + ox + r * math.cos(a0 + sweep), cy + oy + r * math.sin(a0 + sweep)
        strokes.append(f"M{x0:.1f},{y0:.1f} A{r:.1f},{r * rnd.uniform(0.7, 1.1):.1f} {rnd.uniform(0, 90):.0f} 0 1 {x1:.1f},{y1:.1f}")
    twigs = []
    for _ in range(14):
        a = rnd.uniform(0, math.tau)
        r0 = R * 0.95
        r1 = R * rnd.uniform(1.05, 1.22)
        twigs.append(f"M{cx + r0 * math.cos(a):.1f},{cy + r0 * math.sin(a):.1f} L{cx + r1 * math.cos(a):.1f},{cy + r1 * math.sin(a):.1f}")
    body = (f'<ellipse cx="{cx}" cy="104" rx="34" ry="4" fill="{SADDLE}" opacity="0.18"/>'
            f'<g fill="none" stroke="{SADDLE}" stroke-linecap="round"><path d="{" ".join(strokes)}" stroke-width="1.6" opacity="0.85"/>'
            f'<path d="{" ".join(twigs)}" stroke-width="1.8"/></g>')
    write("tumbleweed.svg", svg(120, 110, body))


# ---------------------------------------------------------------- textures

def textures():
    paper = ('<filter id="g"><feTurbulence type="fractalNoise" baseFrequency="0.85" numOctaves="3" stitchTiles="stitch"/>'
             '<feColorMatrix values="0 0 0 0 0.23  0 0 0 0 0.15  0 0 0 0 0.09  0 0 0 0.14 0"/></filter>'
             '<rect width="100%" height="100%" filter="url(#g)"/>')
    write("paper-grain.svg", svg(220, 220, paper, 'width="220" height="220"'))
    wood = ('<filter id="w"><feTurbulence type="fractalNoise" baseFrequency="0.006 0.22" numOctaves="2" seed="4" stitchTiles="stitch"/>'
            '<feColorMatrix values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 0.55 -0.12"/></filter>'
            '<rect width="100%" height="100%" filter="url(#w)"/>')
    write("wood-grain.svg", svg(900, 160, wood, 'width="900" height="160" preserveAspectRatio="none"'))


if __name__ == "__main__":
    desert()
    outlaw_bot()
    outlaw_whale()
    outlaw_bandit()
    tumbleweed()
    textures()
