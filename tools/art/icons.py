"""32x32 item icons.

Icons are drawn in neutral materials; rarity is communicated by the frame and
background the UI paints behind them. Keeping tier out of the bitmap means one
file per base type instead of one per (base x rarity) pair, and it lets an item
change rarity at runtime without swapping textures.
"""
from __future__ import annotations

import math
from typing import Callable

from palette import mat
from pixel import Canvas, RGBA, hex_to_rgba, mix, ramp, shift

ICON = 32
C = ICON // 2


def _finish(c: Canvas, glow: RGBA | None = None) -> Canvas:
    c.outline(hex_to_rgba("#100c1a", 235))
    if glow:
        c.glow(glow, radius=3, strength=0.4)
    return c


def _gem(c: Canvas, x: float, y: float, r: float, color: RGBA) -> None:
    c.poly([(x, y - r), (x + r * 0.8, y), (x, y + r), (x - r * 0.8, y)], color)
    c.poly([(x, y - r), (x + r * 0.4, y - r * 0.2), (x, y + r * 0.2), (x - r * 0.4, y - r * 0.2)],
           mix(color, (255, 255, 255, 255), 0.45))


# --------------------------------------------------------------------------
# weapons
# --------------------------------------------------------------------------
def icon_sword() -> Canvas:
    c = Canvas(ICON, ICON)
    steel, gold, leather = mat("steel"), mat("gold"), mat("leather")
    # The blade is one quad rather than a stack of bars, so it keeps a real
    # width when read along its diagonal.
    c.poly([(9, 23), (13, 27), (27, 8), (28, 3), (23, 5)], steel.base)
    c.shade_body(steel, light=(-0.8, -0.6))
    c.poly([(10, 22), (12, 24), (25, 6), (26, 4)], steel.spec)   # fuller highlight
    c.line(5, 27, 12, 20, gold.base, weight=4)                   # crossguard
    c.line(2, 30, 7, 25, leather.base, weight=3)                 # grip
    c.ellipse(2, 30, 2, 2, gold.light)                           # pommel
    return _finish(c)


def icon_axe() -> Canvas:
    c = Canvas(ICON, ICON)
    steel, wood = mat("steel"), mat("wood")
    c.line(8, 28, 20, 5, wood.mid, weight=3)
    c.poly([(17, 8), (28, 6), (29, 18), (16, 17)], steel.base)
    c.poly([(17, 8), (22, 7), (23, 17), (16, 17)], steel.shadow)
    c.poly([(26, 7), (29, 9), (29, 16), (27, 17)], steel.spec)
    return _finish(c)


def icon_mace() -> Canvas:
    c = Canvas(ICON, ICON)
    steel, wood = mat("steel"), mat("wood")
    c.line(8, 28, 18, 12, wood.mid, weight=3)
    c.ellipse(21, 9, 7, 7, steel.base)
    for i in range(6):
        a = math.tau * i / 6
        c.rect(round(21 + math.cos(a) * 7), round(9 + math.sin(a) * 7), 3, 3, steel.light)
    c.ellipse(19, 7, 2.2, 2.2, steel.spec)
    return _finish(c)


def icon_dagger() -> Canvas:
    c = Canvas(ICON, ICON)
    steel, gold, leather = mat("steel"), mat("gold"), mat("leather")
    for i in range(13):
        t = i / 12
        c.rect(round(11 + t * 11), round(20 - t * 11), max(2, round(5 * (1 - t * 0.6))), 2,
               steel.at(0.5 + 0.35 * (1 - t)))
    c.line(7, 24, 13, 18, gold.base, weight=3)
    c.line(4, 28, 9, 23, leather.base, weight=3)
    return _finish(c)


def icon_spear() -> Canvas:
    c = Canvas(ICON, ICON)
    steel, wood = mat("steel"), mat("wood")
    c.line(5, 28, 21, 8, wood.mid, weight=3)
    c.poly([(23, 3), (27, 10), (20, 12), (18, 8)], steel.base)
    c.poly([(23, 3), (25, 7), (21, 9)], steel.spec)
    c.line(17, 12, 22, 7, mat("gold").base, weight=2)
    return _finish(c)


def icon_bow() -> Canvas:
    c = Canvas(ICON, ICON)
    wood, gold = mat("wood"), mat("gold")
    for i in range(30):
        t = i / 29
        a = math.pi * (t - 0.5) * 1.25
        c.rect(round(10 + math.cos(a) * 8), round(16 - math.sin(a) * 13), 3, 2, wood.at(0.4 + 0.4 * math.cos(a)))
    c.line(11, 4, 11, 28, hex_to_rgba("#e8e0cc"))
    c.rect(9, 14, 4, 5, gold.base)
    return _finish(c)


def icon_staff() -> Canvas:
    c = Canvas(ICON, ICON)
    wood, arc = mat("wood"), mat("arcane")
    c.line(6, 29, 18, 11, wood.mid, weight=3)
    for i in range(10):
        a = math.tau * i / 10
        c.set(round(20 + math.cos(a) * 6), round(9 + math.sin(a) * 6), mat("gold").base)
    _gem(c, 20, 9, 5.5, arc.base)
    return _finish(c, arc.base)


# --------------------------------------------------------------------------
# offhand
# --------------------------------------------------------------------------
def icon_shield() -> Canvas:
    c = Canvas(ICON, ICON)
    steel, gold = mat("steel"), mat("gold")
    c.poly([(6, 5), (26, 5), (26, 18), (16, 28), (6, 18)], steel.base)
    c.shade_body(steel)
    c.poly([(9, 8), (23, 8), (23, 17), (16, 24), (9, 17)], gold.base)
    c.poly([(12, 11), (20, 11), (20, 16), (16, 20), (12, 16)], steel.light)
    _gem(c, 16, 14, 3.5, mat("blood").base)
    return _finish(c)


def icon_orb() -> Canvas:
    c = Canvas(ICON, ICON)
    void = mat("void")
    c.ellipse(16, 16, 10, 10, void.base)
    c.shade_body(void)
    c.ellipse(12, 12, 3.2, 2.4, mix(void.spec, (255, 255, 255, 255), 0.6))
    c.ring(16, 16, 12, 12, mat("gold").base, thickness=1.6)
    return _finish(c, void.base)


def icon_tome() -> Canvas:
    c = Canvas(ICON, ICON)
    leather, gold = mat("leather"), mat("gold")
    c.rect(5, 5, 22, 23, leather.base)
    c.shade_body(leather)
    c.rect(7, 7, 18, 19, hex_to_rgba("#e8dcc0"))
    c.rect(15, 5, 3, 23, shift(leather.base, -0.25))
    for i in range(4):
        c.rect(9, 10 + i * 4, 5, 1, hex_to_rgba("#9a8f74"))
        c.rect(19, 10 + i * 4, 5, 1, hex_to_rgba("#9a8f74"))
    _gem(c, 16, 16, 3.5, gold.base)
    return _finish(c)


# --------------------------------------------------------------------------
# armour
# --------------------------------------------------------------------------
def icon_helm() -> Canvas:
    c = Canvas(ICON, ICON)
    steel, gold = mat("steel"), mat("gold")
    c.ellipse(16, 16, 10, 10, steel.base)
    c.rect(6, 16, 21, 9, steel.base)
    c.shade_body(steel)
    c.rect(11, 14, 11, 4, hex_to_rgba("#0e0a18"))
    c.rect(15, 5, 3, 8, gold.base)
    c.poly([(15, 5), (18, 5), (21, 12), (15, 12)], gold.base)
    return _finish(c)


def icon_chest() -> Canvas:
    c = Canvas(ICON, ICON)
    steel, gold = mat("steel"), mat("gold")
    c.poly([(6, 8), (26, 8), (24, 26), (8, 26)], steel.base)
    c.ellipse(6, 10, 5, 4, steel.base)
    c.ellipse(26, 10, 5, 4, steel.base)
    c.shade_body(steel)
    c.rect(15, 10, 3, 15, shift(steel.base, -0.3))
    _gem(c, 16, 15, 4, gold.base)
    return _finish(c)


def icon_gloves() -> Canvas:
    c = Canvas(ICON, ICON)
    leather, steel = mat("leather"), mat("steel")
    c.rect(9, 13, 13, 13, leather.base)                          # palm
    c.rect(21, 15, 5, 6, leather.base)                           # thumb
    for i in range(4):                                           # fingers, with gaps
        c.rect(9 + i * 3, 6, 2, 8, leather.base)
    c.shade_body(leather)
    for i in range(4):                                           # knuckle plates
        c.rect(9 + i * 3, 12, 2, 2, steel.base)
    c.rect(9, 21, 13, 3, steel.at(0.6))                          # cuff band
    return _finish(c)


def icon_boots() -> Canvas:
    c = Canvas(ICON, ICON)
    leather, steel = mat("leather"), mat("steel")
    c.rect(8, 5, 9, 16, leather.base)
    c.poly([(8, 18), (17, 18), (25, 24), (8, 24)], leather.base)
    c.shade_body(leather)
    c.rect(7, 23, 19, 3, shift(leather.base, -0.4))
    c.rect(8, 12, 9, 3, steel.base)
    return _finish(c)


# --------------------------------------------------------------------------
# jewellery & consumables
# --------------------------------------------------------------------------
def icon_ring() -> Canvas:
    c = Canvas(ICON, ICON)
    gold, arc = mat("gold"), mat("arcane")
    c.ring(16, 19, 9, 9, gold.base, thickness=3.2)
    c.shade_body(gold)
    _gem(c, 16, 9, 5.5, arc.base)
    return _finish(c, arc.base)


def icon_amulet() -> Canvas:
    c = Canvas(ICON, ICON)
    gold, blood = mat("gold"), mat("blood")
    # Two straight chains converging on the bail keeps the pendant attached.
    for side in (-1, 1):
        c.line(16 + side * 10, 4, 16 + side * 1, 13, gold.at(0.55), weight=2)
    c.rect(14, 11, 5, 3, gold.base)                              # bail
    c.poly([(16, 13), (24, 20), (16, 30), (8, 20)], gold.base)
    c.shade_body(gold)
    _gem(c, 16, 21, 5, blood.base)
    return _finish(c, blood.base)


def _flask(body: RGBA, glow: RGBA) -> Canvas:
    c = Canvas(ICON, ICON)
    glass = ramp("#9fd8e8")
    c.poly([(12, 5), (20, 5), (20, 12), (25, 22), (25, 27), (7, 27), (7, 22), (12, 12)], glass.base)
    liquid = Canvas(ICON, ICON)
    liquid.poly([(13, 15), (19, 15), (24, 23), (24, 26), (8, 26), (8, 23)], body)
    liquid.shade_body(ramp("#%02x%02x%02x" % body[:3]))
    c.blit(liquid)
    c.rect(11, 3, 10, 4, mat("leather").base)
    c.rect(9, 18, 2, 4, mix(glass.spec, (255, 255, 255, 255), 0.5))
    return _finish(c, glow)


def icon_potion_health() -> Canvas:
    return _flask(hex_to_rgba("#e0344f"), hex_to_rgba("#ff6b7f"))


def icon_potion_mana() -> Canvas:
    return _flask(hex_to_rgba("#3f7de0"), hex_to_rgba("#6fb4ff"))


def icon_elixir() -> Canvas:
    return _flask(hex_to_rgba("#e0a52f"), hex_to_rgba("#ffd45c"))


def icon_scroll() -> Canvas:
    c = Canvas(ICON, ICON)
    paper = ramp("#e8dcc0")
    c.rect(7, 6, 18, 20, paper.base)
    c.shade_body(paper, strength=0.6)
    c.ellipse(7, 6, 3, 3, paper.light)
    c.ellipse(7, 26, 3, 3, paper.light)
    c.ellipse(25, 6, 3, 3, paper.light)
    c.ellipse(25, 26, 3, 3, paper.light)
    for i in range(4):
        c.rect(11, 11 + i * 4, 11 - (i % 2) * 3, 1, hex_to_rgba("#8c7f62"))
    c.rect(5, 4, 3, 24, mat("wood").base)
    c.rect(24, 4, 3, 24, mat("wood").base)
    return _finish(c)


def icon_gold() -> Canvas:
    c = Canvas(ICON, ICON)
    gold = mat("gold")
    for cx, cy, r in ((11, 22, 6), (21, 22, 6), (16, 14, 7)):
        c.ellipse(cx, cy, r, r * 0.92, gold.base)
    c.shade_body(gold)
    c.ring(16, 14, 4, 3.6, gold.spec, thickness=1.2)
    return _finish(c, gold.base)


def icon_shard() -> Canvas:
    c = Canvas(ICON, ICON)
    arc = mat("arcane")
    c.poly([(16, 3), (24, 14), (16, 29), (8, 14)], arc.base)
    c.shade_body(arc)
    c.poly([(16, 3), (20, 13), (16, 18), (12, 13)], mix(arc.spec, (255, 255, 255, 255), 0.5))
    return _finish(c, arc.base)


def icon_key() -> Canvas:
    c = Canvas(ICON, ICON)
    gold = mat("gold")
    c.ring(10, 10, 6, 6, gold.base, thickness=3)
    c.rect(9, 14, 3, 14, gold.base)
    c.rect(9, 22, 8, 3, gold.base)
    c.rect(9, 26, 6, 3, gold.base)
    c.shade_body(gold)
    return _finish(c, gold.base)


def icon_lootbox() -> Canvas:
    c = Canvas(ICON, ICON)
    wood, gold = mat("wood"), mat("gold")
    c.rect(4, 13, 24, 14, wood.base)
    c.poly([(4, 13), (28, 13), (26, 5), (6, 5)], wood.light)
    c.shade_body(wood)
    c.rect(4, 12, 24, 3, gold.base)
    c.rect(14, 14, 5, 7, gold.base)
    c.set(16, 17, hex_to_rgba("#231a12"))
    return _finish(c, gold.base)


ICONS: dict[str, Callable[[], Canvas]] = {
    "sword": icon_sword,
    "axe": icon_axe,
    "mace": icon_mace,
    "dagger": icon_dagger,
    "spear": icon_spear,
    "bow": icon_bow,
    "staff": icon_staff,
    "shield": icon_shield,
    "orb": icon_orb,
    "tome": icon_tome,
    "helm": icon_helm,
    "chest": icon_chest,
    "gloves": icon_gloves,
    "boots": icon_boots,
    "ring": icon_ring,
    "amulet": icon_amulet,
    "potion_health": icon_potion_health,
    "potion_mana": icon_potion_mana,
    "elixir": icon_elixir,
    "scroll": icon_scroll,
    "gold": icon_gold,
    "shard": icon_shard,
    "key": icon_key,
    "lootbox": icon_lootbox,
}
