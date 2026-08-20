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
from pixel import Canvas, RGBA, hex_to_rgba, mix, ramp, shift

BAND_W = 320
SKY_W, SKY_H = 320, 180
FAR_H, MID_H, GROUND_H = 96, 72, 48


def _wave(x: float, width: int, harmonics: list[tuple[float, float, float]]) -> float:
    """Sum of sines with integer frequencies -> perfectly periodic over width."""
    total = 0.0
    for freq, amp, phase in harmonics:
        total += math.sin(math.tau * freq * x / width + phase) * amp
    return total


def _ridge(c: Canvas, base_y: float, harmonics, color: RGBA, cap: RGBA | None = None) -> None:
    for x in range(c.w):
        h = base_y + _wave(x, c.w, harmonics)
        top = int(round(h))
        c.rect(x, top, 1, c.h - top, color)
        if cap is not None:
            c.rect(x, top, 1, 2, cap)


def make_sky(zone: str) -> Canvas:
    top, bottom, _, _, _ = ZONE_SKIES[zone]
    c = Canvas(SKY_W, SKY_H)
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
    c = Canvas(BAND_W, FAR_H)
    m = ramp(far_hex)
    col = shift(m.base, -0.12)
    cap = shift(m.base, 0.14)

    if zone in ("frostpeak", "wastes", "abyss"):
        _ridge(c, FAR_H * 0.55, [(1, 16, 0.4), (2, 9, 1.9), (5, 4, 0.2)], col,
               hex_to_rgba("#eaf6ff") if zone == "frostpeak" else None)
    elif zone in ("meadows",):
        _ridge(c, FAR_H * 0.66, [(1, 8, 0.9), (3, 4, 2.4), (7, 2, 0.5)], col)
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
    _, _, _, near_hex, _ = ZONE_SKIES[zone]
    c = Canvas(BAND_W, MID_H)
    m = ramp(near_hex)
    col = shift(m.base, -0.05)

    _ridge(c, MID_H * 0.42, [(2, 6, 1.4), (4, 3, 0.3), (9, 1.5, 2.0)], col)

    rng = random.Random((hash(zone) >> 3) & 0xFFFF)
    props = {
        "meadows": "bush", "thornwood": "tree", "crypt": "grave", "wastes": "rock",
        "frostpeak": "rock", "abyss": "coral", "spire": "crystal", "throne": "crystal",
    }[zone]
    detail = shift(col, -0.18)
    for i in range(10):
        x = i * (BAND_W / 10) + rng.randint(2, 24)
        y = MID_H * 0.42 + _wave(x, BAND_W, [(2, 6, 1.4), (4, 3, 0.3), (9, 1.5, 2.0)])
        if props == "bush":
            for k in range(3):
                c.ellipse(x + k * 4 - 4, y - 3, 5, 4, detail)
        elif props == "tree":
            c.rect(x - 1, y - 14, 3, 14, shift(detail, -0.2))
            c.ellipse(x, y - 17, 8, 7, detail)
        elif props == "grave":
            c.rect(x - 3, y - 10, 7, 10, detail)
            c.ellipse(x, y - 10, 3.5, 3, detail)
        elif props == "rock":
            c.ellipse(x, y - 3, 7, 5, detail)
            c.ellipse(x + 5, y - 2, 4, 3, detail)
        elif props == "coral":
            for k in range(3):
                c.line(x, y, x + (k - 1) * 6, y - 12 - k * 2, detail, weight=2)
        elif props == "crystal":
            h = 12 + (i * 5) % 12
            c.poly([(x, y - h), (x + 4, y - h * 0.4), (x, y), (x - 4, y - h * 0.4)], detail)
    return c


def make_ground(zone: str) -> Canvas:
    _, _, _, near_hex, _ = ZONE_SKIES[zone]
    c = Canvas(BAND_W, GROUND_H)
    m = ramp(near_hex)

    for y in range(GROUND_H):
        t = y / (GROUND_H - 1)
        c.rect(0, y, BAND_W, 1, m.at(0.62 - t * 0.42))
    c.rect(0, 0, BAND_W, 2, m.at(0.86))

    rng = random.Random((hash(zone) >> 7) & 0xFFFF)
    speck = m.at(0.30)
    for _ in range(340):
        x, y = rng.randrange(BAND_W), rng.randrange(2, GROUND_H)
        c.rect(x, y, rng.choice((1, 1, 2)), 1, speck)
    for _ in range(26):                            # scattered pebbles on the path
        x, y = rng.randrange(BAND_W), rng.randrange(4, GROUND_H - 4)
        c.ellipse(x, y, rng.randint(1, 3), 1.4, m.at(0.5))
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

    c.outline(hex_to_rgba("#120c1e", 240))
    c.glow(arc.base, radius=5, strength=0.35)
    return c
