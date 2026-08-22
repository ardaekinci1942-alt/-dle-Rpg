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
FAR_H, MID_H, GROUND_H = 96, 150, 64

#: Ink for the scenery. The same line the creatures and the icons carry, so a
#: tree and a wolf standing next to it look like they were drawn by one hand.
SCENE_INK = hex_to_rgba("#1d2334", 245)

#: Colour of the small things scattered across each zone's field.
GROUND_PROP: dict[str, str] = {
    "meadows": "#7fd8ff", "thornwood": "#e86a86", "crypt": "#e8e2cf",
    "wastes": "#8a6a58", "frostpeak": "#c8dcf0", "abyss": "#ffd27a",
    "spire": "#c89aff", "throne": "#ff7ae8",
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


def make_sky(zone: str) -> Canvas:
    top, bottom, _, _, _ = ZONE_SKIES[zone]
    c = Canvas(SKY_W, SKY_H, ART_SCALE)
    a, b = hex_to_rgba(top), hex_to_rgba(bottom)
    for y in range(SKY_H):
        t = y / (SKY_H - 1)
        # ease the gradient so the horizon band is wider than the zenith
        c.rect(0, y, SKY_W, 1, mix(a, b, t ** 0.72))

    rng = random.Random(hash(zone) & 0xFFFF)
    dark = sum(hex_to_rgba(top)[:3]) < 300
    if dark:
        for _ in range(90):
            x, y = rng.randrange(SKY_W), rng.randrange(int(SKY_H * 0.7))
            v = rng.randint(140, 255)
            c.set(x, y, (v, v, min(255, v + 20), rng.randint(90, 255)))

    # a celestial body anchors each zone's light direction
    cx, cy = int(SKY_W * 0.72), int(SKY_H * 0.24)
    if zone in ("meadows", "frostpeak"):
        c.ellipse(cx, cy, 16, 16, hex_to_rgba("#fff4c8", 70))
        c.ellipse(cx, cy, 10, 10, hex_to_rgba("#fffbe8"))
    elif zone in ("wastes",):
        c.ellipse(cx, cy, 20, 20, hex_to_rgba("#ff7a3c", 70))
        c.ellipse(cx, cy, 12, 12, hex_to_rgba("#ffc46b"))
    elif zone in ("crypt", "thornwood"):
        c.ellipse(cx, cy, 11, 11, hex_to_rgba("#e8eaff"))
        c.ellipse(cx + 4, cy - 2, 9, 9, hex_to_rgba(bottom))
    elif zone in ("spire", "throne", "abyss"):
        col = {"spire": "#c89aff", "throne": "#ff5ce0", "abyss": "#3fd0e8"}[zone]
        c.ellipse(cx, cy, 22, 22, hex_to_rgba(col, 55))
        c.ring(cx, cy, 14, 14, hex_to_rgba(col), thickness=2)
    return c


def make_far(zone: str) -> Canvas:
    _, _, far_hex, _, _ = ZONE_SKIES[zone]
    c = Canvas(BAND_W, FAR_H, ART_SCALE)
    m = ramp(far_hex)
    col = shift(m.base, -0.12)
    cap = shift(m.base, 0.14)

    if zone in ("frostpeak", "wastes", "abyss"):
        _ridge(c, FAR_H * 0.55, [(1, 16, 0.4), (2, 9, 1.9), (5, 4, 0.2)], col,
               hex_to_rgba("#eaf6ff") if zone == "frostpeak" else None)
    elif zone in ("meadows",):
        # A wall of green with a treeline on its lip. The stage is three bands
        # deep: this is the back one, and it has to be a mass rather than a
        # thin ridge or the fight happens in front of an empty sky.
        base = FAR_H * 0.42
        crown = shift(m.base, 0.06)
        trunks = Canvas(BAND_W, FAR_H, ART_SCALE)
        for i in range(9):
            x = i * (BAND_W / 9) + 9
            top = base - (14 + (i * 11) % 16)
            trunks.rect(x - 2, top + 5, 4, base - top, shift(col, -0.26))
            trunks.ellipse(x, top, 12, 10, crown)
            trunks.ellipse(x - 8, top + 6, 7, 6, crown)
            trunks.ellipse(x + 8, top + 6, 7, 6, crown)
        trunks.outline(SCENE_INK, weight=INK_WEIGHT * ART_SCALE)
        c.blit(trunks)
        _ridge(c, base, [(1, 5, 0.9), (3, 3, 2.4), (7, 1.5, 0.5)], col)
        for x in range(BAND_W):
            top = int(round(base + _wave(x, BAND_W, [(1, 5, 0.9), (3, 3, 2.4), (7, 1.5, 0.5)])))
            c.rect(x, top, 1, INK_WEIGHT, SCENE_INK)
    elif zone in ("thornwood",):
        _ridge(c, FAR_H * 0.5, [(2, 7, 0.2), (5, 4, 1.2)], col)
        for i in range(16):                       # a treeline of conifer wedges
            x = i * (BAND_W / 16) + 4
            h = 26 + (i * 7) % 16
            c.poly([(x, FAR_H * 0.5 - h), (x + 11, FAR_H * 0.62), (x - 11, FAR_H * 0.62)], shift(col, -0.1))
    elif zone in ("crypt", "throne"):
        for i in range(12):                       # broken pillars / obelisks
            x = i * (BAND_W / 12) + 6
            h = 30 + (i * 13) % 34
            w = 9 + (i % 3) * 3
            c.rect(x - w / 2, FAR_H - h, w, h, col)
            c.rect(x - w / 2, FAR_H - h, w, 2, cap)
        _ridge(c, FAR_H * 0.82, [(1, 4, 0.3), (4, 2, 1.1)], shift(col, -0.15))
    elif zone in ("spire",):
        for i in range(9):                        # floating shards
            x = i * (BAND_W / 9) + 8
            h = 34 + (i * 17) % 30
            c.poly([(x, FAR_H - h - 14), (x + 8, FAR_H - h), (x, FAR_H), (x - 8, FAR_H - h)], col)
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
    }[zone]
    # Two kinds of prop, not one: the zone's signature piece plus the trees
    # that stand behind it. A band with a single repeated shape reads as
    # wallpaper however many of them you draw.
    second = {
        "meadows": "tree", "thornwood": "mushroom", "crypt": "tree", "wastes": "crystal",
        "frostpeak": "tree", "abyss": "mushroom", "spire": "rock", "throne": "rock",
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
            w, hh = ((26, 19) if big else (17, 12))
            w, hh = w * size, hh * size
            stem = hh + (26 if big else 15) * size
            layer.rect(x - w * 0.24, y - stem, max(3, w * 0.48), stem, stalk)
            layer.ellipse(x, y - stem + 1, w, hh, cap)
            layer.rect(x - w, y - stem + 1, w * 2, hh + 1, cap)
        elif kind == "tree":
            hgt = (44 + (i * 11) % 18) * size
            layer.rect(x - 4 * size, y - hgt, 8 * size, hgt, trunk)
            layer.ellipse(x, y - hgt - 8 * size, 24 * size, 19 * size, leaf)
            layer.ellipse(x - 16 * size, y - hgt + 3 * size, 15 * size, 13 * size, leaf)
            layer.ellipse(x + 16 * size, y - hgt + 3 * size, 15 * size, 13 * size, leaf)
        elif kind == "grave":
            hgt = (34 + (i * 9) % 16) * size
            layer.rect(x - 9 * size, y - hgt, 19 * size, hgt, leaf)
            layer.ellipse(x, y - hgt, 9.5 * size, 8 * size, leaf)
        elif kind == "rock":
            layer.ellipse(x, y - 9 * size, 20 * size, 13 * size, leaf)
            layer.ellipse(x + 13 * size, y - 4 * size, 11 * size, 8 * size, leaf)
        elif kind == "coral":
            for k in range(4):
                layer.line(x, y, x + (k - 1.5) * 13 * size, y - (34 + k * 6) * size, leaf, weight=5)
        elif kind == "crystal":
            hgt = (38 + (i * 7) % 26) * size
            layer.poly([(x, y - hgt), (x + 11 * size, y - hgt * 0.4), (x, y),
                        (x - 11 * size, y - hgt * 0.4)], leaf)
    layer.outline(SCENE_INK, weight=INK_WEIGHT * ART_SCALE)
    c.blit(layer)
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
    c.rect(0, 0, BAND_W, INK_WEIGHT, SCENE_INK)
    c.rect(0, lip, BAND_W, 1, shift(m.base, -0.18))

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
        "spire": "shard", "throne": "shard",
    }[zone]
    cap = ramp(GROUND_PROP[zone]).base
    stalk = ramp("#f2f6ff").base
    for i in range(11):
        x = i * (BAND_W / 11) + rng.randint(2, 20)
        y = rng.randrange(lip + 6, GROUND_H - 3)
        k = 0.7 + ((i * 7) % 5) * 0.16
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
    litter.outline(SCENE_INK, weight=INK_WEIGHT * ART_SCALE)
    c.blit(litter)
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
