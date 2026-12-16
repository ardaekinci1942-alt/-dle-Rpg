"""48x48 item icons.

Drawn with the same lit primitives as the characters, so a sword in the bag is
made of the same steel as the one in the hero's hand. Icons stay neutral in
tier: rarity is communicated by the frame the UI paints behind them, which
means one file per base instead of one per (base x rarity) pair, and an item
can change rarity at runtime without swapping textures.
"""
from __future__ import annotations

import math
from typing import Callable

from palette import mat
from pixel import (
    ART_SCALE, INK_WEIGHT, Canvas, Ramp, RGBA, Shaded, hex_to_rgba, mix, ramp, shift, texture,
)

ICON = 48
OUTLINE = hex_to_rgba("#0c0817", 250)


def _new() -> tuple[Canvas, Shaded]:
    c = Canvas(ICON, ICON, ART_SCALE)
    return c, Shaded(c)


def _finish(c: Canvas, glow: RGBA | None = None) -> Canvas:
    c.outline(OUTLINE, weight=INK_WEIGHT * ART_SCALE)
    if glow:
        c.glow(glow, radius=4, strength=0.42)
    return c


def _gem(s: Shaded, x: float, y: float, r: float, m: Ramp) -> None:
    s.slab([(x, y - r), (x + r * 0.78, y), (x, y + r), (x - r * 0.78, y)],
           m, normal=(-0.4, -0.45, 0.8))
    s.slab([(x, y - r), (x + r * 0.38, y - r * 0.2), (x, y + r * 0.25),
            (x - r * 0.38, y - r * 0.2)],
           m.recolour(mix(m.spec, (255, 255, 255, 255), 0.5)), normal=(0, 0, 1), edge_light=False)


# --------------------------------------------------------------------------
# weapons
# --------------------------------------------------------------------------
def icon_sword() -> Canvas:
    c, s = _new()
    steel, gold, leather = mat("steel"), mat("gold"), mat("leather")
    s.capsule(9, 41, 15, 34, 7, 6, leather)
    s.sphere(8, 42, 4, 4, gold)
    s.slab([(7, 33), (20, 28), (23, 32), (10, 37)], gold, normal=(-0.3, -0.5, 0.81))
    s.blade(16, 32, 40, 8, 11, steel, taper=0.5)
    return _finish(c)


def icon_axe() -> Canvas:
    c, s = _new()
    steel, wood, gold = mat("steel"), mat("wood"), mat("gold")
    s.capsule(11, 43, 25, 8, 7, 5.5, wood)
    s.slab([(20, 12), (39, 8), (42, 26), (22, 26)], steel, normal=(0.35, -0.35, 0.87))
    s.slab([(20, 12), (27, 11), (28, 26), (22, 26)], steel.recolour(shift(steel.base, -0.2)),
           normal=(0.05, -0.2, 0.98), edge_light=False)
    s.capsule(21, 11, 21, 27, 5, 5, gold)
    return _finish(c)


def icon_mace() -> Canvas:
    c, s = _new()
    steel, wood, gold = mat("steel"), mat("wood"), mat("gold")
    s.capsule(11, 43, 26, 20, 7, 5.5, wood)
    for i in range(8):
        a = math.tau * i / 8 + 0.2
        s.capsule(30 + math.cos(a) * 6, 15 + math.sin(a) * 6,
                  30 + math.cos(a) * 13, 15 + math.sin(a) * 13, 6, 2, gold)
    s.sphere(30, 15, 10, 10, steel)
    return _finish(c)


def icon_dagger() -> Canvas:
    c, s = _new()
    steel, gold, leather = mat("steel"), mat("gold"), mat("leather")
    s.capsule(12, 40, 17, 34, 6.5, 5.5, leather)
    s.slab([(10, 33), (22, 29), (24, 33), (12, 37)], gold, normal=(-0.3, -0.5, 0.81))
    s.blade(18, 32, 34, 14, 9, steel, taper=0.45)
    return _finish(c)


def icon_spear() -> Canvas:
    c, s = _new()
    steel, wood, gold = mat("steel"), mat("wood"), mat("gold")
    s.capsule(9, 43, 28, 16, 6, 5, wood)
    s.capsule(26, 19, 29, 15, 8, 8, gold)
    s.blade(29, 16, 40, 4, 11, steel, taper=0.8)
    return _finish(c)


def icon_bow() -> Canvas:
    c, s = _new()
    wood, gold = mat("wood"), mat("gold")
    for side in (-1, 1):
        for seg in range(4):
            t0, t1 = seg / 4, (seg + 1) / 4
            a0, a1 = math.pi * 0.5 * t0, math.pi * 0.5 * t1
            s.capsule(11 + math.sin(a0) * 11, 24 + side * math.cos(a0) * -20,
                      11 + math.sin(a1) * 11, 24 + side * math.cos(a1) * -20,
                      6.5 - seg * 0.8, 5.5 - seg * 0.8, wood)
    for yy in range(5, 44):
        c.set(11, yy, hex_to_rgba("#efe6d2"))
    s.capsule(8, 20, 13, 28, 8, 8, gold)
    return _finish(c)


def icon_staff() -> Canvas:
    c, s = _new()
    wood, gold, arc = mat("wood"), mat("gold"), mat("arcane")
    s.capsule(10, 45, 26, 18, 6.5, 5.5, wood)
    for i in range(7):
        a = math.tau * i / 7
        s.capsule(30 + math.cos(a) * 11, 13 + math.sin(a) * 11,
                  30 + math.cos(a) * 8, 13 + math.sin(a) * 8, 5, 3.5, gold)
    s.sphere(30, 13, 8.5, 8.5, arc, bias=0.22)
    return _finish(c, arc.base)


# --------------------------------------------------------------------------
# offhand
# --------------------------------------------------------------------------
def icon_shield() -> Canvas:
    c, s = _new()
    steel, gold, blood = mat("steel"), mat("gold"), mat("blood")
    pts = [(8, 7), (40, 7)]
    for i in range(10):
        t = i / 9
        pts.append((40 - 16 * t * t, 7 + 34 * t))
    for i in range(10):
        t = 1 - i / 9
        pts.append((8 + 16 * t * t, 7 + 34 * t))
    s.slab(pts, steel, normal=(-0.35, -0.4, 0.85))
    texture(c, "metal", steel, density=0.5)
    s.slab([(13, 12), (35, 12), (30, 32), (24, 38), (18, 32)], gold, normal=(-0.2, -0.3, 0.93))
    _gem(s, 24, 21, 6, blood)
    return _finish(c)


def icon_orb() -> Canvas:
    c, s = _new()
    void, gold = mat("void"), mat("gold")
    for i in range(10):
        a = math.tau * i / 10
        s.capsule(24 + math.cos(a) * 17, 24 + math.sin(a) * 17,
                  24 + math.cos(a) * 15, 24 + math.sin(a) * 15, 5, 4, gold)
    s.sphere(24, 24, 15, 15, void)
    s.sphere(18, 18, 4.5, 3.5, void.recolour(mix(void.spec, (255, 255, 255, 255), 0.65)), bias=0.4)
    return _finish(c, void.base)


def icon_tome() -> Canvas:
    c, s = _new()
    leather, gold = mat("leather"), mat("gold")
    paper = ramp("#e8dcc0")
    s.slab([(7, 8), (41, 8), (41, 40), (7, 40)], leather, normal=(-0.3, -0.35, 0.89))
    s.slab([(10, 11), (23, 11), (23, 37), (10, 37)], paper, normal=(-0.45, -0.2, 0.87))
    s.slab([(25, 11), (38, 11), (38, 37), (25, 37)], paper, normal=(0.35, -0.2, 0.91))
    s.capsule(24, 9, 24, 39, 5, 5, leather.recolour(shift(leather.base, -0.28)))
    for i in range(4):
        for x0, x1 in ((12, 21), (27, 36)):
            s.capsule(x0, 15 + i * 5, x1 - (i % 2) * 4, 15 + i * 5, 2, 2, ramp("#9a8f74"))
    _gem(s, 24, 24, 5, gold)
    return _finish(c)


# --------------------------------------------------------------------------
# armour
# --------------------------------------------------------------------------
def icon_helm() -> Canvas:
    c, s = _new()
    steel, gold = mat("steel"), mat("gold")
    s.sphere(24, 23, 16, 16, steel)
    s.slab([(8, 23), (40, 23), (37, 39), (11, 39)], steel, normal=(0.1, 0.3, 0.95))
    texture(c, "metal", steel, density=0.55)
    for xx in range(16, 34):
        for yy in range(20, 26):
            if c.get(xx, yy)[3]:
                c.set(xx, yy, hex_to_rgba("#0b0716"))
    for k in range(7):
        t = k / 6
        h = 11 * math.sin(math.pi * (0.15 + 0.75 * t))
        s.capsule(17 + k * 2.4, 8, 14 + k * 2.4, 8 - h, 4.5, 2, gold)
    return _finish(c)


def icon_chest() -> Canvas:
    c, s = _new()
    steel, gold = mat("steel"), mat("gold")
    # Pauldrons sit level with the collar, not above it - drawn higher the
    # whole icon reads as a helmet with ears.
    s.sphere(10, 17, 7, 5.5, steel)
    s.sphere(38, 17, 7, 5.5, steel)
    s.slab([(12, 14), (24, 11), (24, 40), (14, 38)], steel, normal=(-0.55, -0.35, 0.76))
    s.slab([(24, 11), (36, 14), (34, 38), (24, 40)], steel, normal=(0.4, -0.35, 0.85))
    s.slab([(19, 11), (29, 11), (27, 17), (21, 17)], steel.recolour(shift(steel.base, -0.3)),
           normal=(0, 0.4, 0.92), edge_light=False)
    texture(c, "metal", steel, density=0.5)
    for i in range(2):
        s.capsule(15, 30 + i * 5, 33, 30 + i * 5, 4, 4, steel.recolour(shift(steel.base, -0.14)))
    _gem(s, 24, 20, 6, gold)
    return _finish(c)


def icon_gloves() -> Canvas:
    """A gauntlet, half closed.

    Four identical fingers standing straight up in a row is a comb, and that
    is exactly what this read as in the bag. A hand reads from a *curl*: the
    fingers fan, they are each a different length, the knuckles arc across
    the back of the hand, and a thumb crosses in front of them.
    """
    c, s = _new()
    leather, steel = mat("leather"), mat("steel")
    dark = leather.recolour(shift(leather.base, -0.30))

    # flared cuff at the wrist
    s.capsule(24, 44, 24, 36, 16, 21, dark)
    # the hand itself, one mass - fingers read against it, not instead of it
    s.capsule(23, 36, 25, 22, 25, 23, leather)
    # fingers: fanned, curling right, each a different length
    for i, (fx, top, lean, w) in enumerate(((16.5, 13.5, 1.2, 7.4),
                                            (22.5, 10.5, 1.8, 7.8),
                                            (28.0, 12.0, 2.2, 7.2),
                                            (33.0, 16.0, 2.0, 6.2))):
        s.capsule(fx, 23, fx + lean, top, w, w * 0.84, leather)
        s.sphere(fx + lean * 0.4, top + 1.5, w * 0.46, w * 0.40, steel)   # knuckle plate
    # thumb, across the front and lower than every finger
    s.capsule(14, 29, 9.5, 22, 8.0, 6.4, leather.recolour(shift(leather.base, 0.08)))
    # a steel band at the wrist, the one bright line
    s.capsule(13, 35, 35, 33, 5.5, 5.5, steel)
    return _finish(c)


def icon_boots() -> Canvas:
    c, s = _new()
    leather, steel = mat("leather"), mat("steel")
    s.capsule(17, 8, 17, 30, 15, 13, leather)
    s.slab([(11, 28), (24, 28), (39, 37), (11, 37)], leather, normal=(-0.2, -0.45, 0.87))
    s.slab([(10, 36), (40, 36), (40, 41), (10, 41)], leather.recolour(shift(leather.base, -0.36)),
           normal=(0, -0.3, 0.95))
    s.capsule(11, 18, 24, 18, 5, 5, steel)
    return _finish(c)


# --------------------------------------------------------------------------
# jewellery & consumables
# --------------------------------------------------------------------------
def icon_ring() -> Canvas:
    c, s = _new()
    gold, arc = mat("gold"), mat("arcane")
    for i in range(14):
        a = math.tau * i / 14
        s.capsule(24 + math.cos(a) * 12, 29 + math.sin(a) * 12,
                  24 + math.cos(a) * 11, 29 + math.sin(a) * 11, 6.5, 5.5, gold)
    _gem(s, 24, 13, 8, arc)
    return _finish(c, arc.base)


def icon_amulet() -> Canvas:
    c, s = _new()
    gold, blood = mat("gold"), mat("blood")
    for side in (-1, 1):
        s.capsule(24 + side * 15, 6, 24 + side * 2, 19, 4, 3.5, gold.recolour(gold.at(0.5)))
    s.capsule(21, 17, 27, 17, 6, 6, gold)
    s.slab([(24, 19), (36, 29), (24, 43), (12, 29)], gold, normal=(-0.35, -0.35, 0.87))
    _gem(s, 24, 30, 7, blood)
    return _finish(c, blood.base)


def _flask(liquid: str, glow: RGBA) -> Canvas:
    c, s = _new()
    glass = ramp("#a8dcea")
    leather = mat("leather")
    body = ramp(liquid)
    s.slab([(18, 7), (30, 7), (30, 18), (38, 33), (38, 41), (10, 41), (10, 33), (18, 18)],
           glass, normal=(-0.4, -0.35, 0.85))
    s.slab([(20, 23), (28, 23), (36, 34), (36, 40), (12, 40), (12, 34)],
           body, normal=(-0.35, -0.3, 0.89))
    s.sphere(20, 34, 4, 3, body.recolour(mix(body.spec, (255, 255, 255, 255), 0.4)), bias=0.3)
    s.capsule(19, 5, 29, 5, 7, 7, leather)
    for yy in range(26, 38):
        c.set(14, yy, mix(glass.spec, (255, 255, 255, 255), 0.55))
    return _finish(c, glow)


def icon_potion_health() -> Canvas:
    return _flask("#e0344f", hex_to_rgba("#ff6b7f"))


def icon_potion_mana() -> Canvas:
    return _flask("#3f7de0", hex_to_rgba("#6fb4ff"))


def icon_elixir() -> Canvas:
    return _flask("#e0a52f", hex_to_rgba("#ffd45c"))


def icon_scroll() -> Canvas:
    c, s = _new()
    paper, wood = ramp("#e8dcc0"), mat("wood")
    s.slab([(11, 8), (37, 8), (37, 40), (11, 40)], paper, normal=(-0.3, -0.3, 0.9))
    for i in range(4):
        s.capsule(16, 15 + i * 6, 32 - (i % 2) * 6, 15 + i * 6, 2.5, 2.5, ramp("#8c7f62"))
    for x in (9, 39):
        s.capsule(x, 5, x, 43, 7, 7, wood)
    return _finish(c)


def icon_gold() -> Canvas:
    c, s = _new()
    gold = mat("gold")
    for cx, cy, r in ((16, 33, 9), (32, 33, 9), (24, 20, 11)):
        s.sphere(cx, cy, r, r * 0.9, gold, squash=0.7)
        for i in range(10):
            a = math.tau * i / 10
            s.capsule(cx + math.cos(a) * r * 0.55, cy + math.sin(a) * r * 0.5,
                      cx + math.cos(a) * r * 0.4, cy + math.sin(a) * r * 0.36,
                      3, 2, gold.recolour(gold.at(0.85)))
    return _finish(c, gold.base)


def icon_shard() -> Canvas:
    c, s = _new()
    arc = mat("arcane")
    s.slab([(24, 4), (36, 22), (24, 44), (12, 22)], arc, normal=(-0.4, -0.35, 0.85))
    s.slab([(24, 4), (30, 20), (24, 28), (18, 20)],
           arc.recolour(mix(arc.spec, (255, 255, 255, 255), 0.55)), normal=(0, 0, 1), edge_light=False)
    return _finish(c, arc.base)


def icon_key() -> Canvas:
    c, s = _new()
    gold = mat("gold")
    for i in range(12):
        a = math.tau * i / 12
        s.capsule(16 + math.cos(a) * 9, 14 + math.sin(a) * 9,
                  16 + math.cos(a) * 7, 14 + math.sin(a) * 7, 6, 5, gold)
    s.capsule(16, 22, 16, 42, 6, 5, gold)
    s.capsule(16, 34, 26, 34, 5, 5, gold)
    s.capsule(16, 40, 23, 40, 5, 5, gold)
    return _finish(c, gold.base)


def icon_lootbox() -> Canvas:
    c, s = _new()
    wood, gold = mat("wood"), mat("gold")
    s.slab([(6, 20), (42, 20), (42, 40), (6, 40)], wood, normal=(-0.3, -0.25, 0.92))
    s.slab([(6, 20), (12, 8), (36, 8), (42, 20)], wood.recolour(shift(wood.base, 0.12)),
           normal=(0, -0.7, 0.71))
    texture(c, "cloth", wood, density=0.5)
    s.capsule(6, 19, 42, 19, 5, 5, gold)
    s.slab([(20, 21), (28, 21), (28, 32), (20, 32)], gold, normal=(-0.2, -0.3, 0.93))
    for yy in range(25, 29):
        c.set(24, yy, hex_to_rgba("#241a12"))
    return _finish(c, gold.base)


ICONS: dict[str, Callable[[], Canvas]] = {
    "sword": icon_sword, "axe": icon_axe, "mace": icon_mace, "dagger": icon_dagger,
    "spear": icon_spear, "bow": icon_bow, "staff": icon_staff,
    "shield": icon_shield, "orb": icon_orb, "tome": icon_tome,
    "helm": icon_helm, "chest": icon_chest, "gloves": icon_gloves, "boots": icon_boots,
    "ring": icon_ring, "amulet": icon_amulet,
    "potion_health": icon_potion_health, "potion_mana": icon_potion_mana,
    "elixir": icon_elixir, "scroll": icon_scroll,
    "gold": icon_gold, "shard": icon_shard, "key": icon_key, "lootbox": icon_lootbox,
}
