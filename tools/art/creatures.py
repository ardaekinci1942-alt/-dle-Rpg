"""Procedural creature sprites.

Every enemy and the hero are assembled from a small set of body archetypes.
Each archetype paints its parts into per-material layers, shades each layer
independently, then composites them back-to-front. Working in layers is what
keeps a leather strap reading as leather next to steel plate instead of both
collapsing into one muddy ramp.

All sprites are authored on a 64x64 grid, standing on baseline y=57, facing
right. Enemies are mirrored at runtime so hero and enemy face each other.
"""
from __future__ import annotations

import math
from dataclasses import dataclass, field
from typing import Callable

from palette import mat
from pixel import ART_SCALE, INK_WEIGHT, Canvas, Ramp, RGBA, hex_to_rgba, mix, ramp, shift

SIZE = 64
BASE_Y = 57
MID_X = 32


# --------------------------------------------------------------------------
@dataclass
class Spec:
    """Everything the archetype painters need to know about one creature."""

    key: str
    archetype: str
    skin: str = "flesh"
    cloth: str = "cloth"
    metal: str = "steel"
    accent: str = "gold"
    scale: float = 1.0
    eye: str = "#ffe9a8"
    horns: int = 0
    wings: str = ""          # "" | "bat" | "feather" | "insect"
    tail: str = ""           # "" | "whip" | "spade" | "bushy"
    weapon: str = ""         # "" | "sword" | "axe" | "staff" | "club" | "claw" | "bow"
    hood: bool = False
    crown: bool = False
    aura: str = ""           # material name; adds a bloom pass
    spikes: int = 0
    eyes: int = 2
    legs: int = 2
    boss: bool = False


class Layered:
    """A stack of (canvas, ramp) pairs shaded and composited on demand."""

    def __init__(self) -> None:
        self._layers: list[tuple[Canvas, Ramp | None, float]] = []

    def layer(self, material: Ramp | None = None, strength: float = 1.0) -> Canvas:
        c = Canvas(SIZE, SIZE, ART_SCALE)
        self._layers.append((c, material, strength))
        return c

    def flatten(self) -> Canvas:
        out = Canvas(SIZE, SIZE, ART_SCALE)
        for canvas, material, strength in self._layers:
            if material is not None:
                canvas.shade_body(material, strength=strength)
            out.blit(canvas)
        return out


# --------------------------------------------------------------------------
# shared body parts
# --------------------------------------------------------------------------
def _torso(c: Canvas, cx: int, top: int, w: int, h: int, color: RGBA, taper: float = 0.72) -> None:
    """A tapered trunk: broad at the shoulders, narrow at the waist."""
    for i in range(h):
        t = i / max(1, h - 1)
        ww = w * (1 - (1 - taper) * t)
        half = ww / 2
        c.rect(round(cx - half), top + i, max(1, round(ww)), 1, color)


def _limb(c: Canvas, x0: float, y0: float, x1: float, y1: float, color: RGBA, w0: float, w1: float) -> None:
    """A tapered limb segment drawn as a swept capsule."""
    steps = max(2, int(math.hypot(x1 - x0, y1 - y0) * 2))
    for i in range(steps + 1):
        t = i / steps
        x = x0 + (x1 - x0) * t
        y = y0 + (y1 - y0) * t
        r = (w0 + (w1 - w0) * t) / 2
        c.ellipse(x, y, r, r, color)


def _head(c: Canvas, cx: int, cy: int, rx: float, ry: float, color: RGBA) -> None:
    c.ellipse(cx, cy, rx, ry, color)
    # flatten the crown slightly so heads do not read as perfect balls
    c.rect(round(cx - rx * 0.7), round(cy - ry), max(1, round(rx * 1.4)), 1, color)


def _eyes(c: Canvas, cx: int, cy: int, spread: int, color: RGBA, count: int = 2, glow: bool = True) -> None:
    if count <= 0:
        return
    if count == 1:
        spots = [(cx, cy)]
    elif count == 2:
        spots = [(cx - spread, cy), (cx + spread, cy)]
    elif count == 3:
        spots = [(cx - spread, cy), (cx + spread, cy), (cx, cy - spread - 1)]
    else:
        spots = []
        for i in range(count):
            a = math.tau * i / count
            spots.append((round(cx + math.cos(a) * spread), round(cy + math.sin(a) * spread * 0.7)))
    dark = shift(color, -0.55)
    for x, y in spots:
        if glow:
            c.set(x, y - 1, mix(dark, color, 0.35))
            c.set(x - 1, y, mix(dark, color, 0.35))
            c.set(x + 1, y, mix(dark, color, 0.35))
            c.set(x, y + 1, mix(dark, color, 0.35))
        c.set(x, y, color)


def _horns(c: Canvas, cx: int, cy: int, spread: int, length: int, color: RGBA, curve: float = 0.6) -> None:
    for side in (-1, 1):
        x, y = cx + side * spread, cy
        for i in range(length):
            t = i / max(1, length - 1)
            x += side * (0.55 + curve * t)
            y -= 0.85 - 0.25 * t
            w = max(1, round(2.4 * (1 - t)))
            c.rect(round(x), round(y), w, max(1, w - 1), color)


def _wings(c: Canvas, cx: int, cy: int, span: int, style: str, color: RGBA) -> None:
    if style == "bat":
        for side in (-1, 1):
            pts = [(cx, cy), (cx + side * span, cy - span * 0.55), (cx + side * span * 0.8, cy + span * 0.35)]
            c.poly(pts, color)
            for k in range(1, 3):
                c.line(cx, cy, cx + side * span * (0.55 + 0.22 * k), cy - span * 0.25 + k * 4, shift(color, -0.3))
    elif style == "feather":
        for side in (-1, 1):
            for row in range(4):
                ln = span - row * 3
                yy = cy - 4 + row * 3
                c.line(cx, yy, cx + side * ln, yy + row * 2 - 3, color, weight=2)
    elif style == "insect":
        for side in (-1, 1):
            c.ellipse(cx + side * span * 0.55, cy - 3, span * 0.5, span * 0.28, color)


def _tail(c: Canvas, x: int, y: int, style: str, color: RGBA, direction: int = -1) -> None:
    if style == "whip":
        px, py = x, y
        for i in range(14):
            t = i / 13
            px += direction * 1.1
            py -= math.sin(t * 2.6) * 1.3
            c.ellipse(px, py, max(1, 2.4 * (1 - t)), max(1, 2.2 * (1 - t)), color)
    elif style == "spade":
        px, py = x, y
        for i in range(12):
            t = i / 11
            px += direction * 1.2
            py -= math.sin(t * 2.2) * 1.4
            c.ellipse(px, py, max(1, 2.2 * (1 - t * 0.7)), max(1, 2.0 * (1 - t * 0.7)), color)
        c.poly([(px + direction * 4, py), (px, py - 3), (px, py + 3)], color)
    elif style == "bushy":
        px, py = x, y
        for i in range(9):
            t = i / 8
            px += direction * 1.4
            py -= 1.1
            c.ellipse(px, py, 2.4 + t * 1.8, 2.2 + t * 1.6, color)


def _spikes(c: Canvas, cx: int, top: int, count: int, spread: int, color: RGBA) -> None:
    for i in range(count):
        t = i / max(1, count - 1)
        x = cx - spread + round(2 * spread * t)
        h = 4 - abs(t - 0.5) * 3
        c.poly([(x - 1.5, top), (x + 1.5, top), (x, top - h)], color)


# --------------------------------------------------------------------------
# archetypes
# --------------------------------------------------------------------------
def draw_humanoid(spec: Spec) -> Canvas:
    L = Layered()
    s = spec.scale
    skin, cloth, metal, accent = mat(spec.skin), mat(spec.cloth), mat(spec.metal), mat(spec.accent)

    shoulder_y = round(BASE_Y - 30 * s)
    waist_y = round(BASE_Y - 17 * s)
    head_cy = round(shoulder_y - 6 * s)
    body_w = round(15 * s)

    # back arm ------------------------------------------------------------
    back = L.layer(skin, 0.8)
    _limb(back, MID_X - 5 * s, shoulder_y + 2, MID_X - 9 * s, waist_y + 3, shift(skin.base, -0.18), 5 * s, 3.4 * s)

    # legs ----------------------------------------------------------------
    legs = L.layer(cloth)
    for side, off in ((-1, -4.2), (1, 3.4)):
        _limb(legs, MID_X + off * s, waist_y, MID_X + off * s * 1.25, BASE_Y - 3, cloth.base, 6.2 * s, 4.6 * s)
    boots = L.layer(mat("leather"))
    for off in (-4.6, 3.8):
        boots.ellipse(MID_X + off * s + 1, BASE_Y - 1, 4.0 * s, 2.4 * s, mat("leather").base)

    # torso ---------------------------------------------------------------
    torso = L.layer(cloth)
    _torso(torso, MID_X, shoulder_y, body_w, waist_y - shoulder_y + 3, cloth.base)

    if spec.metal != "none":
        plate = L.layer(metal)
        _torso(plate, MID_X, shoulder_y, body_w, round((waist_y - shoulder_y) * 0.62), metal.base, taper=0.86)
        # pauldrons
        for side in (-1, 1):
            plate.ellipse(MID_X + side * (body_w / 2 - 0.5), shoulder_y + 2, 4.6 * s, 3.6 * s, metal.base)
        trim = L.layer(mat(spec.accent), 0.6)
        trim.rect(MID_X - 2, shoulder_y + 4, 4, round(7 * s), mat(spec.accent).base)

    # front arm + weapon --------------------------------------------------
    front = L.layer(skin)
    hand = (MID_X + 11 * s, waist_y - 2)
    _limb(front, MID_X + 5 * s, shoulder_y + 2, hand[0], hand[1], skin.base, 5.2 * s, 3.4 * s)

    # head ----------------------------------------------------------------
    head = L.layer(skin)
    _head(head, MID_X + 1, head_cy, 7.2 * s, 7.6 * s, skin.base)

    if spec.hood:
        hood = L.layer(cloth)
        hood.ellipse(MID_X + 1, head_cy - 1, 8.6 * s, 8.4 * s, cloth.base)
        hood.poly(
            [(MID_X - 8 * s, head_cy + 2), (MID_X + 10 * s, head_cy + 2),
             (MID_X + 8 * s, head_cy + 10 * s), (MID_X - 7 * s, head_cy + 9 * s)],
            cloth.base,
        )
        cut = Canvas(SIZE, SIZE, ART_SCALE)
        cut.ellipse(MID_X + 3, head_cy + 2, 5.0 * s, 4.2 * s, (0, 0, 0, 255))
        for y in range(SIZE):
            for x in range(SIZE):
                if cut.get(x, y)[3]:
                    hood.erase(x, y)
        void = L.layer(None)
        void.ellipse(MID_X + 3, head_cy + 2, 5.0 * s, 4.2 * s, hex_to_rgba("#0d0a16"))
        _eyes(void, MID_X + 3, head_cy + 2, 2, hex_to_rgba(spec.eye), spec.eyes)
    else:
        hair = ramp("#3a2718")
        hr = L.layer(hair, 0.8)
        hr.ellipse(MID_X, head_cy - 4 * s, 7.2 * s, 4.6 * s, hair.base)
        hr.rect(round(MID_X - 7 * s), round(head_cy - 5 * s), round(4 * s), round(9 * s), hair.base)
        face = L.layer(None)
        _eyes(face, MID_X + 2, head_cy + 1, 3, hex_to_rgba(spec.eye), spec.eyes)

    if spec.horns:
        hl = L.layer(mat("bone"))
        _horns(hl, MID_X + 1, head_cy - 4, round(5 * s), round(7 * s), mat("bone").base)

    if spec.crown:
        cl = L.layer(mat("gold"))
        cy = round(head_cy - 7 * s)
        cl.rect(MID_X - 6, cy, 13, 2, mat("gold").base)
        _spikes(cl, MID_X + 1, cy, 5, 6, mat("gold").base)

    if spec.wings:
        wl = L.layer(mat(spec.cloth if spec.wings == "feather" else "chitin"), 0.7)
        _wings(wl, MID_X, shoulder_y + 4, round(17 * s), spec.wings,
               mat(spec.cloth if spec.wings == "feather" else "chitin").base)
        # wings belong behind the body
        L._layers.insert(0, L._layers.pop())

    if spec.weapon:
        L._layers.append((_weapon_canvas(spec, hand), None, 1.0))

    return L.flatten()


def draw_beast(spec: Spec) -> Canvas:
    L = Layered()
    s = spec.scale
    fur = mat(spec.skin)
    body_y = round(BASE_Y - 17 * s)

    legs = L.layer(fur, 0.75)
    for off in (-9, -5, 5, 9):
        _limb(legs, MID_X + off * s, body_y + 2, MID_X + off * s * 1.1, BASE_Y - 2, shift(fur.base, -0.15), 4.6 * s, 3.4 * s)

    if spec.tail:
        tl = L.layer(fur, 0.8)
        _tail(tl, round(MID_X - 11 * s), body_y - 2, spec.tail, fur.base, direction=-1)

    body = L.layer(fur)
    body.ellipse(MID_X - 1, body_y, 14 * s, 8.4 * s, fur.base)

    if spec.spikes:
        sp = L.layer(mat("bone"))
        _spikes(sp, MID_X - 1, round(body_y - 8 * s), spec.spikes, round(9 * s), mat("bone").base)

    head = L.layer(fur)
    hx, hy = round(MID_X + 12 * s), round(body_y - 5 * s)
    head.ellipse(hx, hy, 7.4 * s, 6.2 * s, fur.base)
    # snout
    head.ellipse(hx + 5 * s, hy + 2, 4.2 * s, 3.0 * s, shift(fur.base, 0.06))
    # ears
    for off in (-3, 2):
        head.poly([(hx + off, hy - 5 * s), (hx + off + 3, hy - 5 * s), (hx + off + 1, hy - 10 * s)], fur.base)

    if spec.horns:
        hl = L.layer(mat("bone"))
        _horns(hl, hx, hy - 4, round(4 * s), round(6 * s), mat("bone").base)

    face = L.layer(None)
    _eyes(face, hx + 2, hy - 1, 3, hex_to_rgba(spec.eye), spec.eyes)
    # fangs
    fang = L.layer(None)
    for off in (3, 6):
        fang.rect(round(hx + off * s), round(hy + 4 * s), 1, 2, hex_to_rgba("#f4f0e4"))

    return L.flatten()


def draw_blob(spec: Spec) -> Canvas:
    L = Layered()
    s = spec.scale
    goo = mat(spec.skin)
    body = L.layer(goo)
    cy = round(BASE_Y - 9 * s)
    # a squashed dome with a wobbling rim reads as viscous rather than solid
    body.ellipse(MID_X, cy, 15 * s, 10 * s, goo.base)
    body.rect(round(MID_X - 15 * s), cy, round(30 * s), round(9 * s), goo.base)
    for i in range(6):
        x = MID_X - 14 * s + i * 5.6 * s
        body.ellipse(x, BASE_Y - 2, 3.2 * s, 2.0 * s, goo.base)
    # clip to the ground line
    for y in range(BASE_Y, SIZE):
        for x in range(SIZE):
            body.erase(x, y)

    gloss = L.layer(None)
    gloss.ellipse(MID_X - 6 * s, cy - 4 * s, 3.4 * s, 2.2 * s, mix(goo.spec, (255, 255, 255, 255), 0.45))

    face = L.layer(None)
    _eyes(face, MID_X, cy, 4, hex_to_rgba(spec.eye), spec.eyes)
    mouth = L.layer(None)
    mouth.rect(MID_X - 2, cy + 5, 5, 1, shift(goo.base, -0.6))

    return L.flatten()


def draw_flyer(spec: Spec) -> Canvas:
    L = Layered()
    s = spec.scale
    skin = mat(spec.skin)
    cy = round(BASE_Y - 26 * s)

    wl = L.layer(mat("chitin"), 0.7)
    _wings(wl, MID_X, cy, round(19 * s), spec.wings or "bat", mat("chitin").base)

    body = L.layer(skin)
    body.ellipse(MID_X, cy, 6.4 * s, 7.6 * s, skin.base)
    body.ellipse(MID_X, cy + 6 * s, 4.4 * s, 4.2 * s, skin.base)

    if spec.horns:
        hl = L.layer(mat("bone"))
        _horns(hl, MID_X, cy - 5, round(3 * s), round(5 * s), mat("bone").base)

    face = L.layer(None)
    _eyes(face, MID_X, cy - 1, 3, hex_to_rgba(spec.eye), spec.eyes)

    claws = L.layer(mat("bone"), 0.8)
    for off in (-4, 3):
        _limb(claws, MID_X + off * s, cy + 8 * s, MID_X + off * s, cy + 13 * s, mat("bone").base, 2.4 * s, 1.2 * s)

    return L.flatten()


def draw_undead(spec: Spec) -> Canvas:
    L = Layered()
    s = spec.scale
    bone = mat("bone")
    cloth = mat(spec.cloth)
    shoulder_y = round(BASE_Y - 29 * s)
    waist_y = round(BASE_Y - 16 * s)
    head_cy = round(shoulder_y - 6 * s)

    back = L.layer(bone, 0.8)
    _limb(back, MID_X - 4 * s, shoulder_y + 2, MID_X - 9 * s, waist_y + 2, shift(bone.base, -0.2), 3.2 * s, 2.2 * s)

    legs = L.layer(bone, 0.85)
    for off in (-4.0, 3.2):
        _limb(legs, MID_X + off * s, waist_y, MID_X + off * s * 1.2, BASE_Y - 2, bone.base, 3.6 * s, 2.6 * s)

    if spec.cloth != "none":
        robe = L.layer(cloth)
        robe.poly(
            [(MID_X - 8 * s, shoulder_y + 4), (MID_X + 8 * s, shoulder_y + 4),
             (MID_X + 11 * s, BASE_Y), (MID_X - 11 * s, BASE_Y)],
            cloth.base,
        )

    ribs = L.layer(bone)
    _torso(ribs, MID_X, shoulder_y, round(13 * s), waist_y - shoulder_y, bone.base, taper=0.55)
    gap = Canvas(SIZE, SIZE, ART_SCALE)
    for i in range(3):
        gap.rect(MID_X - 6, shoulder_y + 4 + i * 3, 13, 1, (0, 0, 0, 255))
    for y in range(SIZE):
        for x in range(SIZE):
            if gap.get(x, y)[3] and ribs.get(x, y)[3]:
                ribs.set(x, y, shift(bone.base, -0.5))

    front = L.layer(bone)
    hand = (MID_X + 11 * s, waist_y - 3)
    _limb(front, MID_X + 4 * s, shoulder_y + 2, hand[0], hand[1], bone.base, 3.4 * s, 2.2 * s)

    skull = L.layer(bone)
    _head(skull, MID_X + 1, head_cy, 6.6 * s, 6.8 * s, bone.base)
    skull.rect(round(MID_X - 2), round(head_cy + 4 * s), 6, 3, bone.base)

    sockets = L.layer(None)
    for off in (-3, 2):
        sockets.rect(round(MID_X + off), round(head_cy - 1), 3, 3, hex_to_rgba("#120c1c"))
    _eyes(sockets, MID_X + 1, head_cy, 3, hex_to_rgba(spec.eye), spec.eyes)
    for i in range(3):
        sockets.set(MID_X - 1 + i * 2, round(head_cy + 5 * s), hex_to_rgba("#120c1c"))

    if spec.hood:
        hood = L.layer(cloth)
        hood.ellipse(MID_X + 1, head_cy - 2, 8.4 * s, 7.4 * s, cloth.base)
        hood.rect(round(MID_X - 8 * s), head_cy - 2, round(16 * s), 4, cloth.base)

    if spec.crown:
        cl = L.layer(mat("gold"))
        cy = round(head_cy - 7 * s)
        cl.rect(MID_X - 6, cy, 13, 2, mat("gold").base)
        _spikes(cl, MID_X + 1, cy, 5, 6, mat("gold").base)

    if spec.weapon:
        L._layers.append((_weapon_canvas(spec, hand), None, 1.0))

    return L.flatten()


def draw_elemental(spec: Spec) -> Canvas:
    L = Layered()
    s = spec.scale
    core = mat(spec.skin)
    cy = round(BASE_Y - 24 * s)

    shards = L.layer(core, 0.9)
    for i in range(7):
        a = math.tau * i / 7 + 0.4
        r = 15 * s
        x = MID_X + math.cos(a) * r
        y = cy + math.sin(a) * r * 0.8
        size = 3.0 + 1.6 * math.sin(i * 2.1)
        shards.poly([(x, y - size), (x + size * 0.7, y), (x, y + size), (x - size * 0.7, y)], core.base)

    body = L.layer(core)
    body.ellipse(MID_X, cy, 10 * s, 11 * s, core.base)
    body.poly([(MID_X, cy - 13 * s), (MID_X + 7 * s, cy), (MID_X, cy + 13 * s), (MID_X - 7 * s, cy)], core.base)

    inner = L.layer(None)
    inner.ellipse(MID_X, cy, 5.0 * s, 5.6 * s, mix(core.spec, (255, 255, 255, 255), 0.55))

    face = L.layer(None)
    _eyes(face, MID_X, cy, 3, hex_to_rgba(spec.eye), spec.eyes)

    out = L.flatten()
    out.glow(hex_to_rgba(spec.eye), radius=4, strength=0.6)
    return out


def draw_construct(spec: Spec) -> Canvas:
    L = Layered()
    s = spec.scale
    metal = mat(spec.metal)
    accent = mat(spec.accent)
    cy = round(BASE_Y - 26 * s)

    limbs = L.layer(metal, 0.8)
    for side in (-1, 1):
        limbs.rect(round(MID_X + side * 13 * s - 3), cy - 2, 6, 7, shift(metal.base, -0.15))
        limbs.rect(round(MID_X + side * 8 * s - 3), round(BASE_Y - 12 * s), 6, 10, shift(metal.base, -0.15))

    body = L.layer(metal)
    body.rect(round(MID_X - 9 * s), cy - 9, round(18 * s), round(20 * s), metal.base)
    body.poly([(MID_X - 9 * s, cy - 9), (MID_X + 9 * s, cy - 9), (MID_X + 6 * s, cy - 14), (MID_X - 6 * s, cy - 14)], metal.base)

    runes = L.layer(accent, 0.5)
    for i in range(3):
        runes.rect(MID_X - 5, cy - 4 + i * 5, 11, 2, accent.base)

    head = L.layer(metal)
    head.rect(round(MID_X - 5 * s), round(cy - 22 * s), round(10 * s), round(9 * s), metal.base)

    face = L.layer(None)
    _eyes(face, MID_X, round(cy - 18 * s), 3, hex_to_rgba(spec.eye), spec.eyes)

    out = L.flatten()
    if spec.aura:
        out.glow(hex_to_rgba(spec.eye), radius=3, strength=0.4)
    return out


def draw_aberration(spec: Spec) -> Canvas:
    L = Layered()
    s = spec.scale
    flesh = mat(spec.skin)
    cy = round(BASE_Y - 22 * s)

    tent = L.layer(flesh, 0.75)
    for i in range(6):
        t = i / 5
        a = math.pi * (0.15 + 0.7 * t)
        x, y = MID_X, cy + 6 * s
        for k in range(11):
            kt = k / 10
            x += math.cos(a) * 1.9
            y += abs(math.sin(a)) * 1.7 + math.sin(kt * 4 + i) * 0.5
            if y > BASE_Y - 1:
                y = BASE_Y - 1
            tent.ellipse(x, y, max(1, 2.8 * (1 - kt * 0.75)), max(1, 2.6 * (1 - kt * 0.75)), shift(flesh.base, -0.12))

    body = L.layer(flesh)
    body.ellipse(MID_X, cy, 13 * s, 12 * s, flesh.base)

    maw = L.layer(None)
    maw.ellipse(MID_X, cy + 5 * s, 6.0 * s, 3.4 * s, hex_to_rgba("#1a0c1c"))
    for i in range(6):
        x = MID_X - 5 + i * 2
        maw.poly([(x, cy + 3 * s), (x + 1.6, cy + 3 * s), (x + 0.8, cy + 6 * s)], hex_to_rgba("#efe6d8"))

    face = L.layer(None)
    _eyes(face, MID_X, cy - 3 * s, 4, hex_to_rgba(spec.eye), spec.eyes)

    out = L.flatten()
    if spec.aura:
        out.glow(hex_to_rgba(spec.eye), radius=4, strength=0.45)
    return out


def draw_dragon(spec: Spec) -> Canvas:
    L = Layered()
    s = spec.scale
    hide = mat(spec.skin)
    body_y = round(BASE_Y - 22 * s)

    wl = L.layer(mat("chitin"), 0.7)
    _wings(wl, MID_X - 4, body_y - 6, round(24 * s), "bat", mat("chitin").base)

    tl = L.layer(hide, 0.8)
    _tail(tl, round(MID_X - 14 * s), body_y + 2, "spade", hide.base, direction=-1)

    legs = L.layer(hide, 0.8)
    for off in (-7, 6):
        _limb(legs, MID_X + off * s, body_y + 6, MID_X + off * s * 1.2, BASE_Y - 2, shift(hide.base, -0.14), 6.0 * s, 4.0 * s)

    body = L.layer(hide)
    body.ellipse(MID_X - 2, body_y + 2, 15 * s, 10 * s, hide.base)

    neck = L.layer(hide)
    _limb(neck, MID_X + 7 * s, body_y - 2, MID_X + 13 * s, body_y - 13 * s, hide.base, 8.0 * s, 5.4 * s)

    head = L.layer(hide)
    hx, hy = round(MID_X + 14 * s), round(body_y - 15 * s)
    head.ellipse(hx, hy, 7.0 * s, 5.0 * s, hide.base)
    head.poly([(hx + 3, hy - 2), (hx + 9 * s, hy + 1), (hx + 3, hy + 4)], hide.base)

    sp = L.layer(mat("bone"))
    _spikes(sp, MID_X - 2, round(body_y - 9 * s), 6, round(12 * s), mat("bone").base)
    _horns(sp, hx - 1, hy - 3, 3, round(8 * s), mat("bone").base, curve=0.35)

    face = L.layer(None)
    _eyes(face, hx + 2, hy - 1, 3, hex_to_rgba(spec.eye), spec.eyes)

    out = L.flatten()
    if spec.aura:
        out.glow(hex_to_rgba(spec.eye), radius=4, strength=0.5)
    return out


def draw_arachnid(spec: Spec) -> Canvas:
    L = Layered()
    s = spec.scale
    shell = mat(spec.skin)
    cy = round(BASE_Y - 14 * s)

    legs = L.layer(shell, 0.7)
    for side in (-1, 1):
        for k in range(4):
            knee_x = MID_X + side * (9 + k * 3.4) * s
            knee_y = cy - (9 - k * 3) * s
            foot_x = MID_X + side * (15 + k * 4.2) * s
            _limb(legs, MID_X + side * 4 * s, cy - 2, knee_x, knee_y, shift(shell.base, -0.2), 3.0 * s, 2.2 * s)
            _limb(legs, knee_x, knee_y, foot_x, BASE_Y - 1, shift(shell.base, -0.26), 2.2 * s, 1.2 * s)

    abdomen = L.layer(shell)
    abdomen.ellipse(MID_X - 6 * s, cy - 3 * s, 10 * s, 8.5 * s, shell.base)

    head = L.layer(shell)
    head.ellipse(MID_X + 7 * s, cy, 6.4 * s, 5.2 * s, shell.base)

    mark = L.layer(None)
    mark.poly([(MID_X - 6 * s, cy - 8 * s), (MID_X - 3 * s, cy - 3 * s),
               (MID_X - 6 * s, cy + 2 * s), (MID_X - 9 * s, cy - 3 * s)],
              hex_to_rgba(spec.eye, 190))

    face = L.layer(None)
    _eyes(face, round(MID_X + 8 * s), round(cy - 1), 2, hex_to_rgba(spec.eye), max(4, spec.eyes))
    fangs = L.layer(mat("bone"))
    for off in (-1, 2):
        fangs.rect(round(MID_X + 11 * s + off), round(cy + 3 * s), 1, 3, mat("bone").base)

    return L.flatten()


ARCHETYPES: dict[str, Callable[[Spec], Canvas]] = {
    "arachnid": draw_arachnid,
    "humanoid": draw_humanoid,
    "beast": draw_beast,
    "blob": draw_blob,
    "flyer": draw_flyer,
    "undead": draw_undead,
    "elemental": draw_elemental,
    "construct": draw_construct,
    "aberration": draw_aberration,
    "dragon": draw_dragon,
}


# --------------------------------------------------------------------------
# weapons (also exported standalone for the hero's equipment layer)
# --------------------------------------------------------------------------
def _weapon_canvas(spec: Spec, hand: tuple[float, float]) -> Canvas:
    c = Canvas(SIZE, SIZE, ART_SCALE)
    draw_weapon(c, spec.weapon, hand[0], hand[1], spec.metal, spec.accent, spec.scale)
    return c


def draw_weapon(c: Canvas, kind: str, hx: float, hy: float, metal_name: str = "steel",
                accent_name: str = "gold", s: float = 1.0) -> None:
    metal, accent, wood = mat(metal_name), mat(accent_name), mat("wood")
    if kind == "sword":
        c.line(hx - 4, hy + 3, hx + 4, hy - 5, wood.shadow, weight=3)          # grip
        c.rect(round(hx - 5), round(hy - 6), 11, 2, accent.base)               # crossguard
        for i in range(20):
            t = i / 19
            x = hx + 4 + t * 13 * s
            y = hy - 6 - t * 15 * s
            w = max(1, round(4 * (1 - t * 0.55)))
            c.rect(round(x - w / 2), round(y), w, 2, metal.at(0.55 + 0.35 * (1 - t)))
        c.set(round(hx + 17 * s), round(hy - 21 * s), metal.spec)
    elif kind == "axe":
        c.line(hx - 3, hy + 6, hx + 5, hy - 14 * s, wood.mid, weight=3)
        c.poly([(hx + 1, hy - 9), (hx + 13 * s, hy - 14 * s), (hx + 14 * s, hy - 3 * s), (hx + 2, hy - 1)], metal.base)
        c.poly([(hx + 1, hy - 9), (hx + 6, hy - 10), (hx + 7, hy - 3), (hx + 2, hy - 1)], metal.shadow)
    elif kind == "staff":
        c.line(hx - 2, hy + 8, hx + 3, hy - 20 * s, wood.mid, weight=3)
        c.ellipse(hx + 3, hy - 23 * s, 4.4 * s, 4.4 * s, accent.base)
        c.ellipse(hx + 2, hy - 24 * s, 2.0 * s, 2.0 * s, mix(accent.spec, (255, 255, 255, 255), 0.5))
    elif kind == "club":
        c.line(hx - 3, hy + 5, hx + 4, hy - 10 * s, wood.mid, weight=3)
        c.ellipse(hx + 6, hy - 14 * s, 6.0 * s, 7.0 * s, wood.light)
        for i in range(5):
            a = math.tau * i / 5
            c.rect(round(hx + 6 + math.cos(a) * 5), round(hy - 14 * s + math.sin(a) * 6), 2, 2, metal.base)
    elif kind == "dagger":
        c.line(hx - 2, hy + 3, hx + 2, hy - 2, wood.shadow, weight=3)
        c.rect(round(hx - 3), round(hy - 3), 7, 2, accent.base)
        for i in range(10):
            t = i / 9
            c.rect(round(hx + 2 + t * 5 * s), round(hy - 4 - t * 8 * s), max(1, round(3 * (1 - t * 0.5))), 2,
                   metal.at(0.6 + 0.3 * (1 - t)))
    elif kind == "bow":
        for i in range(24):
            t = i / 23
            a = math.pi * (t - 0.5) * 1.15
            c.set(round(hx + 2 + math.cos(a) * 4 * s), round(hy - math.sin(a) * 15 * s), wood.mid)
        c.line(hx + 2, hy - 15 * s, hx + 2, hy + 15 * s, hex_to_rgba("#e8e0cc"))
    elif kind == "claw":
        for i in range(3):
            c.line(hx, hy + i * 3 - 3, hx + 8 * s, hy + i * 3 - 8, mat("bone").base, weight=2)
    elif kind == "scythe":
        c.line(hx - 3, hy + 8, hx + 4, hy - 20 * s, wood.shadow, weight=3)
        for i in range(18):
            t = i / 17
            a = math.pi * (0.05 + t * 0.55)
            x = hx + 4 + math.cos(a) * 16 * s - 3
            y = hy - 20 * s + math.sin(a) * 9 * s
            c.rect(round(x), round(y), max(1, round(3 * (1 - t * 0.6))), 2, metal.at(0.5 + 0.4 * (1 - t)))


def render(spec: Spec) -> Canvas:
    """Draw a creature and finish it with an outline and contact shadow."""
    body = ARCHETYPES[spec.archetype](spec)
    body.outline(hex_to_rgba("#140f22", 235), weight=INK_WEIGHT * ART_SCALE)

    out = Canvas(SIZE, SIZE, ART_SCALE)
    if spec.archetype not in ("flyer", "elemental"):
        out.shadow_blob(MID_X, BASE_Y + 2, 15 * spec.scale, 3.6 * spec.scale, 80)
    out.blit(body)
    return out


# --------------------------------------------------------------------------
# the hero
# --------------------------------------------------------------------------
# The player character gets a hand-tuned painter rather than the generic
# humanoid one: it is on screen every second of the game, so silhouette,
# face and gear readability all matter more here than anywhere else.

@dataclass
class HeroTier:
    key: str
    cloth: str
    metal: str
    accent: str
    cape: float          # 0 = none, 1 = full
    plate: bool
    helm: str            # "" | "circlet" | "helm" | "winged"
    glow: str = ""


HERO_TIERS: list[HeroTier] = [
    HeroTier("novice", "leather", "iron", "bronze", 0.0, False, ""),
    HeroTier("adventurer", "cloth", "steel", "bronze", 0.55, False, "circlet"),
    HeroTier("knight", "obsidian", "steel", "gold", 0.9, True, "helm"),
    HeroTier("champion", "obsidian", "gold", "arcane", 1.0, True, "winged", glow="arcane"),
]


def draw_hero(tier: HeroTier) -> Canvas:
    L = Layered()
    skin = mat("flesh")
    cloth = mat(tier.cloth)
    metal = mat(tier.metal)
    accent = mat(tier.accent)
    hair = ramp("#4a2f1e")

    shoulder_y, waist_y, head_cy = 26, 40, 19

    # cape ----------------------------------------------------------------
    if tier.cape > 0:
        cp = L.layer(accent, 0.75)
        spread = 7 + 6 * tier.cape
        drop = BASE_Y - 4 if tier.cape > 0.8 else waist_y + 8
        cp.poly(
            [(MID_X - 2, shoulder_y - 2), (MID_X + 4, shoulder_y - 2),
             (MID_X - 3, drop), (MID_X - spread, drop - 2), (MID_X - spread + 2, shoulder_y + 4)],
            accent.base,
        )

    # back arm ------------------------------------------------------------
    back = L.layer(skin, 0.75)
    _limb(back, MID_X - 3, shoulder_y + 1, MID_X - 8, waist_y + 1, shift(skin.base, -0.2), 5, 3.4)
    if tier.plate:
        bp = L.layer(metal, 0.75)
        bp.ellipse(MID_X - 6, shoulder_y + 1, 4.2, 3.6, shift(metal.base, -0.18))

    # legs ----------------------------------------------------------------
    legs = L.layer(cloth)
    _limb(legs, MID_X - 3, waist_y - 1, MID_X - 5, BASE_Y - 4, cloth.base, 6.4, 4.8)
    _limb(legs, MID_X + 3, waist_y - 1, MID_X + 5, BASE_Y - 4, cloth.base, 6.4, 4.8)
    if tier.plate:
        greaves = L.layer(metal, 0.85)
        for off in (-4, 5):
            greaves.rect(MID_X + off - 3, waist_y + 1, 7, BASE_Y - waist_y - 4, metal.base)
    boots = L.layer(mat("leather"))
    for off in (-5, 5):
        boots.ellipse(MID_X + off + 1, BASE_Y - 2, 4.4, 2.8, mat("leather").base)

    # torso ---------------------------------------------------------------
    torso = L.layer(cloth)
    _torso(torso, MID_X, shoulder_y - 2, 16, waist_y - shoulder_y + 5, cloth.base, taper=0.68)

    chest = L.layer(metal)
    if tier.plate:
        _torso(chest, MID_X, shoulder_y - 2, 16, 12, metal.base, taper=0.88)
        chest.ellipse(MID_X, shoulder_y + 3, 5.4, 4.6, shift(metal.base, 0.08))
    else:
        # a simple strap-and-buckle harness for the early tiers
        chest.line(MID_X - 6, shoulder_y - 1, MID_X + 5, shoulder_y + 9, mat("leather").base, weight=3)
        chest.rect(MID_X - 8, waist_y - 3, 17, 3, mat("leather").base)
    emblem = L.layer(accent, 0.55)
    emblem.poly([(MID_X, shoulder_y + 1), (MID_X + 3, shoulder_y + 5), (MID_X, shoulder_y + 9), (MID_X - 3, shoulder_y + 5)], accent.base)

    # front arm -----------------------------------------------------------
    front = L.layer(skin)
    hand = (MID_X + 12.0, waist_y - 6.0)
    _limb(front, MID_X + 4, shoulder_y + 1, hand[0], hand[1], skin.base, 5.4, 3.6)
    if tier.plate:
        fp = L.layer(metal)
        fp.ellipse(MID_X + 6, shoulder_y, 4.8, 4.0, metal.base)
        fp.rect(MID_X + 9, waist_y - 9, 5, 5, metal.base)
    elif tier.helm:
        fp = L.layer(mat("leather"), 0.8)
        fp.rect(MID_X + 9, waist_y - 9, 5, 4, mat("leather").base)

    # head ----------------------------------------------------------------
    head = L.layer(skin)
    _head(head, MID_X + 1, head_cy, 7.0, 7.4, skin.base)
    head.ellipse(MID_X + 6, head_cy + 2, 2.2, 2.6, skin.base)   # nose/jaw push forward

    if tier.helm in ("", "circlet"):
        hr = L.layer(hair, 0.8)
        hr.ellipse(MID_X - 1, head_cy - 4, 7.0, 4.4, hair.base)
        hr.rect(MID_X - 7, head_cy - 5, 4, 10, hair.base)       # back of the hair mass
        hr.poly([(MID_X - 7, head_cy + 4), (MID_X - 3, head_cy + 4), (MID_X - 5, head_cy + 10)], hair.base)

    face = L.layer(None)
    brow = shift(skin.base, -0.34)
    for ex in (MID_X + 2, MID_X + 5):
        face.set(ex, head_cy - 2, brow)                 # a single brow pixel per eye
        face.set(ex, head_cy, hex_to_rgba("#241c33"))   # pupil
    face.set(MID_X + 6, head_cy, hex_to_rgba("#6fa8e0"))
    face.rect(MID_X + 3, head_cy + 4, 3, 1, shift(skin.base, -0.30))  # mouth

    # helm ----------------------------------------------------------------
    if tier.helm == "circlet":
        cl = L.layer(accent)
        cl.rect(MID_X - 7, head_cy - 4, 15, 2, accent.base)
        cl.ellipse(MID_X + 1, head_cy - 4, 2.0, 2.0, mix(accent.spec, (255, 255, 255, 255), 0.4))
    elif tier.helm in ("helm", "winged"):
        hl = L.layer(metal)
        hl.ellipse(MID_X + 1, head_cy - 1, 7.6, 7.4, metal.base)
        hl.rect(MID_X - 7, head_cy - 1, 16, 5, metal.base)
        slit = Canvas(SIZE, SIZE, ART_SCALE)
        slit.rect(MID_X + 1, head_cy - 1, 7, 3, (0, 0, 0, 255))
        for y in range(SIZE):
            for x in range(SIZE):
                if slit.get(x, y)[3] and hl.get(x, y)[3]:
                    hl.set(x, y, hex_to_rgba("#0e0a18"))
        crest = L.layer(accent)
        if tier.helm == "winged":
            for side in (-1, 1):
                for k in range(3):
                    crest.poly(
                        [(MID_X + 1, head_cy - 5),
                         (MID_X + 1 + side * (4 + k * 2.4), head_cy - 6 - k * 1.6),
                         (MID_X + 1 + side * (4 + k * 2.4), head_cy - 3 - k * 1.6)],
                        accent.at(0.75 - k * 0.12))
        else:
            crest.rect(MID_X - 1, head_cy - 12, 4, 7, accent.base)
            crest.poly([(MID_X - 1, head_cy - 12), (MID_X + 3, head_cy - 12), (MID_X + 6, head_cy - 6), (MID_X - 1, head_cy - 6)], accent.base)
        eye = L.layer(None)
        _eyes(eye, MID_X + 3, head_cy, 2, hex_to_rgba("#8fd4ff"), 2)

    out = L.flatten()
    out.outline(hex_to_rgba("#140f22", 240), weight=INK_WEIGHT * ART_SCALE)
    if tier.glow:
        out.glow(mat(tier.glow).base, radius=3, strength=0.35)

    final = Canvas(SIZE, SIZE, ART_SCALE)
    final.shadow_blob(MID_X, BASE_Y + 2, 14, 3.4, 85)
    final.blit(out)
    return final


def hero_weapon(kind: str, metal_name: str = "steel", accent_name: str = "gold") -> Canvas:
    """Weapon rendered on its own layer, anchored to the hero's front hand."""
    c = Canvas(SIZE, SIZE, ART_SCALE)
    draw_weapon(c, kind, MID_X + 12.0, 34.0, metal_name, accent_name, 1.0)
    c.outline(hex_to_rgba("#140f22", 235), weight=INK_WEIGHT * ART_SCALE)
    return c
