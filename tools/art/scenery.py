"""Parallax scenery.

Each zone is built from four horizontally tileable bands. Tileability is not
optional here: the battle stage scrolls these forever, so every silhouette is
generated from a sum of sine waves whose periods divide the band width exactly,
which makes the left and right edges line up by construction.
"""
from __future__ import annotations

import math
import random

from palette import ZONE_SKIES
from pixel import ART_SCALE, INK_WEIGHT, Canvas, RGBA, hex_to_rgba, mix, ramp, shift

BAND_W = 320
SKY_W, SKY_H = 320, 180
# The near band is tall on purpose: a tree the height of a character's knee
# reads as a shrub, and a screen full of shrubs reads as an empty field. The
# reference's trees stand taller than its cast, so these do too.
FAR_H, MID_H, GROUND_H = 140, 150, 64
FRAME_W, FRAME_H = 320, 320

#: Ink for the scenery. The same line the creatures and the icons carry, so a
#: tree and a wolf standing next to it look like they were drawn by one hand.
SCENE_INK = hex_to_rgba("#1d2334", 245)

#: Colour of the small things scattered across each zone's field.
GROUND_PROP: dict[str, str] = {
    "meadows": "#7fd8ff", "thornwood": "#e86a86", "crypt": "#e8e2cf",
    "wastes": "#8a6a58", "frostpeak": "#c8dcf0", "abyss": "#ffd27a",
    "spire": "#c89aff", "throne": "#ff7ae8", "dunes": "#ffe08a",
    "marsh": "#a8ff7a", "cavern": "#7fffe8", "skyreach": "#fff0c0",
    "necropolis": "#ff8a9a", "dreamveil": "#a8ffe8",
}


def _wave(x: float, width: int, harmonics: list[tuple[float, float, float]]) -> float:
    """Sum of sines with integer frequencies -> perfectly periodic over width."""
    total = 0.0
    for freq, amp, phase in harmonics:
        total += math.sin(math.tau * freq * x / width + phase) * amp
    return total


def _ridge(c: Canvas, base_y: float, harmonics, color: RGBA, cap: RGBA | None = None) -> None:
    for x in range(c.lw):
        h = base_y + _wave(x, c.lw, harmonics)
        top = int(round(h))
        c.rect(x, top, 1, c.lh - top, color)
        if cap is not None:
            c.rect(x, top, 1, 2, cap)


# --------------------------------------------------------------------------
# painted bands
# --------------------------------------------------------------------------
# The cast keeps its ink line; the scenery does not. That split is deliberate
# and copied from the reference: a backdrop drawn with the same heavy outline
# as the characters competes with them, while a *painted* backdrop - soft
# gradients, atmospheric haze, no border - pushes back and lets the fight sit
# in front of it. It is also the only way to get depth out of four flat bands.


def _haze(c: Canvas, sky: RGBA, from_y: float, to_y: float, strength: float) -> None:
    """Fades a band toward the sky colour with distance, as air does.

    This one pass is most of what makes a hill read as *far* rather than as a
    green shape: nothing else in the picture says distance.
    """
    s = c.s
    top, bot = int(from_y * s), int(to_y * s)
    span = max(1, bot - top)
    for y in range(max(0, top), min(c.h, bot)):
        t = 1.0 - (y - top) / span
        amount = strength * t * t
        if amount <= 0.002:
            continue
        for x in range(c.w):
            cur = c.px[x, y]
            if cur[3]:
                c.px[x, y] = mix(cur, (sky[0], sky[1], sky[2], cur[3]), amount)


def _cloud_bank(c: Canvas, cx: float, cy: float, w: float, h: float,
                body: RGBA, lit: RGBA, seed: int) -> None:
    """A cloud: overlapping lobes, with the sunward side picked out.

    Three tones and no outline. A cloud with a border is a sticker.
    """
    rng = random.Random(seed)
    lobes = []
    n = 4 + rng.randint(0, 2)
    for i in range(n):
        t = i / max(1, n - 1)
        lx = cx + (t - 0.5) * w
        ly = cy + math.sin(t * math.pi) * -h * 0.35 + rng.uniform(-h * 0.1, h * 0.1)
        lr = h * (0.55 + math.sin(t * math.pi) * 0.55) * rng.uniform(0.85, 1.15)
        lobes.append((lx, ly, lr))
    for lx, ly, lr in lobes:
        c.ellipse(lx, ly, lr * 1.25, lr, body)
    for lx, ly, lr in lobes:                      # the lit crowns, on top
        c.ellipse(lx, ly - lr * 0.34, lr * 0.95, lr * 0.62, lit)
    # A flat underside, so the bank sits on a line instead of floating as blobs.
    c.rect(cx - w * 0.55, cy, w * 1.1, max(1.0, h * 0.28), body)


def make_sky(zone: str) -> Canvas:
    """Gradient, cloud banks and the zone's light source."""
    top, bottom, _, _, glow_hex = ZONE_SKIES[zone]
    c = Canvas(SKY_W, SKY_H, ART_SCALE)
    a, b = hex_to_rgba(top), hex_to_rgba(bottom)
    for y in range(SKY_H):
        t = y / (SKY_H - 1)
        # eased so the bright band near the horizon is wide
        c.rect(0, y, SKY_W, 1, mix(a, b, t ** 0.72))

    rng = random.Random(hash(zone) & 0xFFFF)
    # Stars belong to the zones that are actually at night, not to every zone
    # whose sky happens to be dark - the Ember Wastes are lit by a volcano at
    # midday and had a starfield over it.
    night = zone in ("crypt", "abyss", "spire", "throne", "cavern", "necropolis", "dreamveil")
    dark = night
    if night:
        for _ in range(90):
            x, y = rng.randrange(SKY_W), rng.randrange(int(SKY_H * 0.7))
            v = rng.randint(140, 255)
            c.set(x, y, (v, v, min(255, v + 20), rng.randint(90, 255)))

    # -- the light source, before the clouds so they can pass in front -------
    cx, cy = int(SKY_W * 0.72), int(SKY_H * 0.24)
    glow = hex_to_rgba(glow_hex)
    if zone in ("meadows", "frostpeak"):
        c.ellipse(cx, cy, 22, 22, mix(glow, hex_to_rgba(top), 0.55))
        c.ellipse(cx, cy, 15, 15, mix(glow, (255, 255, 255, 255), 0.35))
        c.ellipse(cx, cy, 10, 10, hex_to_rgba("#fffbe8"))
    elif zone == "wastes":
        c.ellipse(cx, cy, 26, 26, mix(glow, hex_to_rgba(top), 0.6))
        c.ellipse(cx, cy, 15, 15, hex_to_rgba("#ffc46b"))
    elif zone in ("crypt", "thornwood"):
        c.ellipse(cx, cy, 15, 15, mix(glow, hex_to_rgba(top), 0.5))
        c.ellipse(cx, cy, 11, 11, hex_to_rgba("#e8eaff"))
        c.ellipse(cx + 4, cy - 2, 9, 9, hex_to_rgba(bottom))
    else:
        c.ellipse(cx, cy, 28, 28, mix(glow, hex_to_rgba(top), 0.65))
        c.ring(cx, cy, 16, 16, glow, thickness=3)

    # -- cloud banks --------------------------------------------------------
    # Two ranks: high and small, low and wide. The low ones carry the horizon.
    # Sparse and high. A sky filled edge to edge with cloud is not a sky; it is
    # a ceiling, and it buries the landmark the far band exists to show. The
    # lower third stays open so the horizon can be seen against it.
    body = mix(hex_to_rgba(bottom), (255, 255, 255, 255), 0.42 if not dark else 0.16)
    lit = mix(body, (255, 255, 255, 255), 0.45)
    for i in range(3):
        x = (i + 0.5) * (SKY_W / 3) + rng.randint(-22, 22)
        _cloud_bank(c, x, SKY_H * 0.17 + rng.randint(-7, 7), 54, 11, body, lit, seed=i)
    low = mix(body, hex_to_rgba(bottom), 0.45)
    low_lit = mix(low, (255, 255, 255, 255), 0.34)
    for i in range(2):
        x = (i + 0.5) * (SKY_W / 2) + rng.randint(-30, 30)
        _cloud_bank(c, x, SKY_H * 0.40 + rng.randint(-6, 6), 92, 15, low, low_lit, seed=10 + i)
    return c


#: The one big thing on each zone's horizon. A backdrop without a landmark is
#: a colour; with one it is a place, and the player can tell at a glance that
#: they have travelled somewhere.
LANDMARK: dict[str, str] = {
    "meadows": "hills", "thornwood": "forest", "crypt": "spires", "wastes": "volcano",
    "frostpeak": "peaks", "abyss": "trench", "spire": "tower", "throne": "tower",
    "dunes": "hills", "marsh": "forest", "cavern": "spires", "skyreach": "peaks",
    "necropolis": "spires", "dreamveil": "tower",
}


def _mountain(c: Canvas, cx: float, base_y: float, w: float, h: float,
              rock: RGBA, lit: RGBA, snow: RGBA | None = None) -> None:
    """A shaded peak: dark mass, sunward face, optional cap."""
    c.poly([(cx, base_y - h), (cx + w / 2, base_y), (cx - w / 2, base_y)], rock)
    c.poly([(cx, base_y - h), (cx - w * 0.16, base_y), (cx - w / 2, base_y)], lit)
    if snow is not None:
        cap = h * 0.24
        c.poly([(cx, base_y - h), (cx + w * 0.17, base_y - h + cap),
                (cx, base_y - h + cap * 0.72), (cx - w * 0.17, base_y - h + cap)], snow)


def make_far(zone: str) -> Canvas:
    """The horizon: one landmark, hazed into the sky behind it.

    The band is tall and the landmark fills it, because this band is drawn
    *above* the near one - if the silhouette does not clear the treeline it may
    as well not be there, which is exactly what an earlier, shorter far band
    did to every peak in Frostpeak.
    """
    top, sky_bottom, far_hex, _, _ = ZONE_SKIES[zone]
    c = Canvas(BAND_W, FAR_H, ART_SCALE)
    m = ramp(far_hex)
    # Darker than the near band by design. Distance washes colour out, and the
    # haze pass below does that; starting pale as well leaves a white void.
    rock = shift(m.base, -0.34)
    lit = shift(m.base, -0.06)
    sky = hex_to_rgba(sky_bottom)
    kind = LANDMARK[zone]
    base = FAR_H * 0.84

    if kind == "volcano":
        # The cone, then a lava throat and streams down the sunward face.
        _mountain(c, BAND_W * 0.5, base, 210, 104, rock, lit)
        _mountain(c, BAND_W * 0.16, base, 110, 56, shift(rock, -0.08), shift(lit, -0.1))
        _mountain(c, BAND_W * 0.86, base, 118, 60, shift(rock, -0.08), shift(lit, -0.1))
        lava = hex_to_rgba("#ff8a2c")
        hot = hex_to_rgba("#ffe07a")
        cx = BAND_W * 0.5
        c.poly([(cx, base - 104), (cx + 14, base - 88), (cx - 14, base - 88)], lava)
        c.poly([(cx, base - 101), (cx + 7, base - 92), (cx - 7, base - 92)], hot)
        # Streams that widen as they run, and stop short of the base - a line
        # straight to the ground reads as a wire, not as flowing rock.
        for k, reach in ((-1, 0.72), (1, 0.58), (-0.45, 0.9), (0.5, 0.85)):
            x0, y0 = cx + k * 6, base - 90
            x1, y1 = cx + k * 42 * reach, base - 104 * (1 - reach)
            c.poly([(x0 - 1.8, y0), (x0 + 1.8, y0), (x1 + 5, y1), (x1 - 4, y1)], lava)
            c.poly([(x0 - 0.7, y0), (x0 + 0.7, y0), (x1 + 2, y1), (x1 - 1.5, y1)], hot)
    elif kind == "peaks":
        snow = hex_to_rgba("#eef8ff")
        # Two ranks, the back one paler and further up: one row of triangles is
        # a sawtooth, two is a mountain range.
        for x, w, h in ((0.30, 130, 74), (0.70, 122, 68)):
            _mountain(c, BAND_W * x, base - 14, w, h,
                      mix(rock, sky, 0.42), mix(lit, sky, 0.42), mix(snow, sky, 0.3))
        for x, w, h in ((0.14, 128, 78), (0.5, 176, 108), (0.88, 138, 84)):
            _mountain(c, BAND_W * x, base, w, h, rock, lit, snow)
    elif kind == "tower":
        for x in (0.14, 0.86):
            _mountain(c, BAND_W * x, base, 124, 58, shift(rock, -0.1), shift(lit, -0.12))
        cx, w = BAND_W * 0.5, 38
        c.rect(cx - w / 2, base - 116, w, 116, rock)
        c.rect(cx - w / 2, base - 116, w * 0.42, 116, lit)
        for k in range(5):                       # tapering tiers
            ww = w + 14 - k * 3
            c.rect(cx - ww / 2, base - 116 + k * 24, ww, 6, shift(rock, 0.06))
        c.poly([(cx, base - 148), (cx + 23, base - 116), (cx - 23, base - 116)], shift(lit, 0.08))
    elif kind == "spires":
        for i in range(7):
            x = (i + 0.5) * (BAND_W / 7)
            h = 54 + (i * 17) % 58
            w = 17 + (i % 3) * 7
            c.rect(x - w / 2, base - h, w, h, rock)
            c.rect(x - w / 2, base - h, w * 0.4, h, lit)
            c.poly([(x, base - h - 15), (x + w / 2, base - h), (x - w / 2, base - h)], lit)
    elif kind == "forest":
        for i in range(13):
            x = (i + 0.5) * (BAND_W / 13)
            h = 62 + (i * 13) % 34
            c.poly([(x, base - h), (x + 17, base), (x - 17, base)], rock)
            c.poly([(x, base - h), (x - 5, base), (x - 17, base)], lit)
    elif kind == "trench":
        for i in range(5):
            x = (i + 0.5) * (BAND_W / 5)
            h = 46 + (i * 19) % 46
            c.poly([(x, base - h), (x + 30, base), (x - 30, base)], rock)
            c.ellipse(x, base - h, 10, 8, shift(lit, 0.2))
    else:                                        # rolling hills
        _ridge(c, base - 62, [(1, 15, 0.6), (2, 9, 2.1), (5, 4, 0.4)], mix(rock, sky, 0.35))
        _ridge(c, base - 32, [(1, 13, 2.4), (3, 6, 0.9)], rock)
        _ridge(c, base - 12, [(2, 8, 0.4), (4, 4, 1.7)], lit)

    # Everything above the base fades into the sky it stands against. Gently:
    # at the strength this once ran, Frostpeak's peaks vanished into their own
    # white sky and the zone had no horizon at all.
    _haze(c, sky, 0, base, 0.30)
    _ridge(c, base, [(2, 3, 0.9), (5, 2, 2.2)], shift(m.base, -0.20))
    return c


def make_mid(zone: str) -> Canvas:
    """The near band: a low ridge with props standing on it.

    Props are drawn into their own layer and outlined in one pass before being
    laid over the ridge. Outlining each one separately would be the same
    picture; outlining them together is one traversal, and props that overlap
    end up sharing a line the way a drawn cluster of bushes does.
    """
    _, _, _, near_hex, _ = ZONE_SKIES[zone]
    c = Canvas(BAND_W, MID_H, ART_SCALE)
    m = ramp(near_hex)
    col = m.base

    harmonics = [(2, 6, 1.4), (4, 3, 0.3), (9, 1.5, 2.0)]
    # The ground the props stand on sits low in a tall band, leaving the room
    # above it for the props themselves.
    horizon = MID_H - 26
    _ridge(c, horizon, harmonics, col)

    rng = random.Random((hash(zone) >> 3) & 0xFFFF)
    props = {
        "meadows": "mushroom", "thornwood": "tree", "crypt": "grave", "wastes": "rock",
        "frostpeak": "rock", "abyss": "coral", "spire": "crystal", "throne": "crystal",
        "dunes": "rock", "marsh": "mushroom", "cavern": "crystal", "skyreach": "rock",
        "necropolis": "grave", "dreamveil": "crystal",
    }[zone]
    # Two kinds of prop, not one: the zone's signature piece plus the trees
    # that stand behind it. A band with a single repeated shape reads as
    # wallpaper however many of them you draw.
    second = {
        "meadows": "tree", "thornwood": "mushroom", "crypt": "tree", "wastes": "crystal",
        "frostpeak": "tree", "abyss": "mushroom", "spire": "rock", "throne": "rock",
        "dunes": "crystal", "marsh": "tree", "cavern": "rock", "skyreach": "crystal",
        "necropolis": "tree", "dreamveil": "coral",
    }[zone]

    layer = Canvas(BAND_W, MID_H, ART_SCALE)
    leaf = shift(m.base, 0.10)
    trunk = ramp("#8a5a2e").base
    cap = ramp("#7ff0dc").base
    stalk = ramp("#f2f6ff").base
    # Laid down back to front in two passes, so the shorter pieces overlap the
    # taller ones and the band has depth rather than a single row of silhouettes.
    # Few and far apart. The characters fight in front of this band, and a row
    # of props at every interval turns into a picket fence they stand behind.
    # Gaps are what make the ones that are there read as landmarks.
    plan: list[tuple[float, str, float]] = []
    for i in range(5):
        plan.append((i * (BAND_W / 5) + rng.randint(6, 34), second, 0.9))
    for i in range(4):
        plan.append((i * (BAND_W / 4) + rng.randint(24, 60), props, 1.0))

    for i, (x, kind, size) in enumerate(plan):
        y = horizon + _wave(x, BAND_W, harmonics)
        if kind == "mushroom":
            # The reference's signature prop: a fat pale stalk under a wide
            # mint cap, in two sizes so a row of them is not a fence.
            big = i % 2 == 0
            w, hh = ((22, 16) if big else (15, 11))
            w, hh = w * size, hh * size
            stem = hh + (18 if big else 11) * size
            layer.rect(x - w * 0.24, y - stem, max(3, w * 0.48), stem, stalk)
            layer.ellipse(x, y - stem + 1, w, hh, cap)
            layer.rect(x - w, y - stem + 1, w * 2, hh + 1, cap)
        elif kind == "tree":
            hgt = (32 + (i * 11) % 14) * size
            layer.rect(x - 4 * size, y - hgt, 8 * size, hgt, trunk)
            layer.ellipse(x, y - hgt - 6 * size, 21 * size, 16 * size, leaf)
            layer.ellipse(x - 14 * size, y - hgt + 3 * size, 13 * size, 11 * size, leaf)
            layer.ellipse(x + 14 * size, y - hgt + 3 * size, 13 * size, 11 * size, leaf)
        elif kind == "grave":
            hgt = (26 + (i * 9) % 12) * size
            layer.rect(x - 9 * size, y - hgt, 19 * size, hgt, leaf)
            layer.ellipse(x, y - hgt, 9.5 * size, 8 * size, leaf)
        elif kind == "rock":
            layer.ellipse(x, y - 9 * size, 20 * size, 13 * size, leaf)
            layer.ellipse(x + 13 * size, y - 4 * size, 11 * size, 8 * size, leaf)
        elif kind == "coral":
            for k in range(4):
                layer.line(x, y, x + (k - 1.5) * 12 * size, y - (26 + k * 5) * size, leaf, weight=5)
        elif kind == "crystal":
            hgt = (30 + (i * 7) % 18) * size
            layer.poly([(x, y - hgt), (x + 11 * size, y - hgt * 0.4), (x, y),
                        (x - 11 * size, y - hgt * 0.4)], leaf)
    # Shaded, not outlined: the near band is scenery, and scenery that carries
    # the same ink line as the cast fights it for attention.
    layer.inner_shadow(shift(m.base, -0.45), 0.45)
    layer.rim_light(shift(m.base, 0.35), 0.30)
    c.blit(layer)
    _haze(c, hex_to_rgba(ZONE_SKIES[zone][1]), 0, horizon, 0.22)
    return c


def make_ground(zone: str) -> Canvas:
    """The field the fight stands on: two flat greens under an ink horizon."""
    _, _, _, near_hex, _ = ZONE_SKIES[zone]
    c = Canvas(BAND_W, GROUND_H, ART_SCALE)
    m = ramp(near_hex)

    # Two flat bands, not a gradient: a strip of lighter ground at the horizon
    # and the field below it. The line between them is the horizon, and it is
    # drawn in ink like everything else.
    lip = int(GROUND_H * 0.22)
    c.rect(0, 0, BAND_W, lip, m.at(0.68))
    c.rect(0, lip, BAND_W, GROUND_H - lip, m.at(0.52))
    # A lip of shadow where the field meets the horizon, instead of an ink rule.
    for i in range(4):
        c.rect(0, i, BAND_W, 1, mix(m.at(0.68), shift(m.base, -0.5), 0.55 - i * 0.13))
    c.rect(0, lip, BAND_W, 1, shift(m.base, -0.14))

    rng = random.Random((hash(zone) >> 7) & 0xFFFF)
    # Grass first, as texture.
    tuft = shift(m.base, -0.16)
    for _ in range(46):
        x, y = rng.randrange(BAND_W), rng.randrange(lip + 3, GROUND_H - 2)
        c.line(x, y, x + rng.choice((-2, 2)), y - 3, tuft, weight=1)
        c.line(x, y, x, y - 4, tuft, weight=1)
    for _ in range(11):
        x, y = rng.randrange(BAND_W), rng.randrange(lip + 4, GROUND_H - 4)
        c.ellipse(x, y, rng.randint(2, 4), 2, shift(m.base, 0.12))

    # Then things standing *on* it, outlined like everything else. The field
    # the fight happens on was the emptiest part of the picture: a flat green
    # slab with a few scratches. What fills a scene is objects, not texture.
    litter = Canvas(BAND_W, GROUND_H, ART_SCALE)
    small = {
        "meadows": "toadstool", "thornwood": "toadstool", "crypt": "bone",
        "wastes": "stone", "frostpeak": "stone", "abyss": "shell",
        "spire": "shard", "throne": "shard", "dunes": "stone",
        "marsh": "toadstool", "cavern": "shard", "skyreach": "stone",
        "necropolis": "bone", "dreamveil": "shard",
    }[zone]
    cap = ramp(GROUND_PROP[zone]).base
    stalk = ramp("#f2f6ff").base
    for i in range(7):
        x = i * (BAND_W / 7) + rng.randint(4, 30)
        y = rng.randrange(lip + 6, GROUND_H - 3)
        k = 1.15 + ((i * 7) % 5) * 0.22
        if small == "toadstool":
            litter.rect(x - 1, y - 5 * k, 2.5, 5 * k, stalk)
            litter.ellipse(x, y - 5 * k, 5 * k, 3.4 * k, cap)
            litter.rect(x - 5 * k, y - 5 * k, 10 * k, 2, cap)
        elif small == "bone":
            litter.rect(x - 5 * k, y - 1.5, 10 * k, 2.4, cap)
            litter.ellipse(x - 5 * k, y - 0.4, 2 * k, 2 * k, cap)
            litter.ellipse(x + 5 * k, y - 0.4, 2 * k, 2 * k, cap)
        elif small == "stone":
            litter.ellipse(x, y, 5 * k, 3 * k, cap)
        elif small == "shell":
            litter.ellipse(x, y, 4 * k, 4 * k, cap)
            litter.rect(x - 4 * k, y, 8 * k, 3, cap)
        else:
            litter.poly([(x, y - 8 * k), (x + 3 * k, y - 3 * k), (x, y), (x - 3 * k, y - 3 * k)], cap)
    litter.inner_shadow(shift(m.base, -0.5), 0.4)
    c.blit(litter)
    return c


def make_frame(zone: str) -> Canvas:
    """Foreground foliage hugging the left and right edges of the stage.

    This is the one band that does not scroll and does not tile: it is pinned
    to the edges of the screen, in front of the field, and it is what turns
    four flat strips into a scene the fight is happening *inside* of. Every
    painted idle game frames its stage this way - a dark, near-silhouette mass
    at each side, out of focus and out of the light, so the eye is pushed to
    the lit middle where the characters are.

    The middle is left empty on purpose. A frame that reaches the centre is a
    wall, and the cast fights behind it.
    """
    _, _, _, near_hex, _ = ZONE_SKIES[zone]
    c = Canvas(FRAME_W, FRAME_H, ART_SCALE)
    m = ramp(near_hex)
    # Nearly a silhouette: foreground this close to the viewer is unlit.
    # Pulled toward one deep ink rather than just darkened: shifting a pale
    # zone's own hue down only gives pale grey, and Frostpeak's frame came out
    # lighter than the mountains it was supposed to be standing in front of.
    dark = mix(shift(m.base, -0.5), hex_to_rgba("#141a28"), 0.55)
    edge = mix(dark, m.base, 0.22)
    rng = random.Random((hash(zone) >> 11) & 0xFFFF)
    kind = {
        "meadows": "leaves", "thornwood": "leaves", "crypt": "stone", "wastes": "stone",
        "frostpeak": "stone", "abyss": "leaves", "spire": "shard", "throne": "shard",
        "dunes": "stone", "marsh": "leaves", "cavern": "shard", "skyreach": "stone",
        "necropolis": "stone", "dreamveil": "shard",
    }[zone]

    # The left edge grows rightwards and the right edge grows leftwards, so
    # `side` is the direction *into* the frame from each corner.
    for ox, side in ((0, 1), (FRAME_W, -1)):
        if kind == "leaves":
            # A bough entering from the top corner, and a clump rising from the
            # bottom one, so the frame reads as depth on both axes.
            for i in range(7):
                t = i / 6
                lx = ox + side * (4 + t * 62)
                ly = 6 + t * 46 + rng.uniform(-5, 5)
                r = 30 - t * 13
                c.ellipse(lx, ly, r * 1.25, r * 0.8, dark)
            for i in range(5):
                t = i / 4
                lx = ox + side * (2 + t * 54)
                ly = FRAME_H - 4 - t * 40 + rng.uniform(-6, 6)
                r = 34 - t * 15
                c.ellipse(lx, ly, r * 1.15, r * 0.9, dark)
        elif kind == "stone":
            # A pillar of rock cut off by the edge of the frame.
            c.poly([(ox, 0), (ox + side * 54, 0), (ox + side * 30, FRAME_H * 0.42),
                    (ox + side * 46, FRAME_H), (ox, FRAME_H)], dark)
            c.poly([(ox + side * 30, FRAME_H * 0.42), (ox + side * 46, FRAME_H),
                    (ox + side * 34, FRAME_H)], edge)
            for i in range(3):
                y = FRAME_H * (0.2 + i * 0.28)
                c.ellipse(ox + side * (30 + rng.randint(0, 16)), y, 15, 11, dark)
        else:                                    # shard
            for i in range(4):
                bx = ox + side * (6 + i * 15)
                h = FRAME_H * (0.86 - i * 0.16)
                w = 26 - i * 4
                c.poly([(bx, FRAME_H - h), (bx + side * w, FRAME_H - h * 0.55),
                        (bx + side * w * 0.6, FRAME_H), (bx, FRAME_H)], dark)
            c.poly([(ox, 0), (ox + side * 46, 0), (ox + side * 18, FRAME_H * 0.3), (ox, FRAME_H * 0.34)], dark)
    return c


def make_emblem() -> Canvas:
    """The crest used on the title screen and as the app icon."""
    c = Canvas(96, 96)
    gold, arc, steel = ramp("#e8b64c"), ramp("#5ee0d0"), ramp("#cfd8e8")

    # --- wings: individual tapered feathers fanned back and up ------------
    for side in (-1, 1):
        for k in range(7):
            t = k / 6
            length = 12 + 22 * math.sin(math.pi * (0.25 + 0.6 * t))
            angle = math.radians(196 + 26 * t) if side < 0 else math.radians(-16 - 26 * t)
            ox, oy = 48 + side * 6, 46 - k * 3
            tipx = ox + math.cos(angle) * length
            tipy = oy + math.sin(angle) * length
            c.poly(
                [(ox, oy - 2), (tipx, tipy - 1), (tipx, tipy + 3), (ox, oy + 4)],
                gold.at(0.78 - t * 0.30),
            )
            c.line(ox, oy + 1, tipx, tipy + 1, gold.at(0.92 - t * 0.25))

    # --- heater shield ----------------------------------------------------
    shield = Canvas(96, 96)
    pts = [(28, 22), (68, 22)]
    for i in range(13):                       # sample the curved right flank
        t = i / 12
        pts.append((68 - 20 * t * t, 22 + 58 * t))
    for i in range(13):                       # mirror it for the left flank
        t = 1 - i / 12
        pts.append((28 + 20 * t * t, 22 + 58 * t))
    shield.poly(pts, gold.mid)
    shield.shade_body(gold, strength=0.9)
    shield.rect(28, 22, 41, 3, gold.spec)
    c.blit(shield)

    # --- sword laid over the shield ---------------------------------------
    blade = Canvas(96, 96)
    for i in range(34):
        t = i / 33
        w = max(3, round(10 * (1 - t * 0.42)))
        blade.rect(48 - w // 2, 72 - int(t * 52), w, 2, steel.at(0.42 + 0.42 * (1 - t)))
    blade.poly([(43, 20), (53, 20), (48, 9)], steel.at(0.88))
    blade.rect(34, 66, 29, 5, gold.mid)       # crossguard
    blade.rect(44, 71, 9, 15, ramp("#6b4a2c").mid)
    blade.ellipse(48, 87, 4, 4, gold.light)   # pommel
    c.blit(blade)

    _gem_c = Canvas(96, 96)                   # the heart gem
    _gem_c.poly([(48, 38), (56, 47), (48, 58), (40, 47)], arc.mid)
    _gem_c.poly([(48, 38), (52, 46), (48, 50), (44, 46)], mix(arc.spec, (255, 255, 255, 255), 0.55))
    c.blit(_gem_c)

    c.outline(hex_to_rgba("#120c1e", 240), weight=INK_WEIGHT * ART_SCALE)
    c.glow(arc.base, radius=5, strength=0.35)
    return c
