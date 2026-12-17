"""Premium creature painting.

Every character is assembled back-to-front from analytically lit primitives
(`pixel.Shaded`) rather than filled and re-lit afterwards, and each part is
stamped with a dark seam so overlapping forms stay readable.

Canvas is 96x96, ground line at y=88, everything faces right. Enemies are
mirrored by the renderer so the two combatants face each other.
"""
from __future__ import annotations

import math
from dataclasses import dataclass, field
from typing import Callable

from palette import mat
from pixel import (
    ART_SCALE, BANDS, INK_WEIGHT, Canvas, Ramp, RGBA, Shaded, hex_to_rgba, mix, ramp, shift,
    seed_of, stamp, texture, contact_shadow, transform,
)

SIZE = 96
BASE_Y = 88
MID_X = 48


# --------------------------------------------------------------------------
# animation
# --------------------------------------------------------------------------
@dataclass
class Pose:
    """One frame's worth of deformation, applied while a creature is painted.

    Every painter reads the fields that apply to its body plan and ignores the
    rest, so one pose vocabulary drives a biped, a quadruped and a floating
    shard cluster without a per-archetype rig. Angles are radians, offsets are
    pixels at scale 1, and every field is zero or one at rest so an unposed
    call renders exactly the original sprite.
    """

    # whole body
    bob: float = 0.0          # vertical offset, negative is up
    lean: float = 0.0         # horizontal offset, positive is forward
    tilt: float = 0.0         # rotation about the feet, for deaths
    squash: float = 1.0       # <1 flattens, >1 stretches
    # limbs (biped and quadruped)
    front_arm: float = 0.0    # swing, positive is forward
    back_arm: float = 0.0
    front_leg: float = 0.0    # stride, positive is forward
    back_leg: float = 0.0
    head: float = 0.0         # head lead/lag
    # wings, tails, tentacles, orbiting shards
    flap: float = 0.0         # -1 down .. 1 up
    sway: float = 0.0         # phase for tails and tentacles
    spin: float = 0.0         # rotation for shard rings
    pulse: float = 0.0        # -1 .. 1 core brightness
    # presentation
    flash: float = 0.0        # 0..1 white-out, for the hurt frame
    alpha: float = 1.0

    def offset(self, k: float = 1.0) -> tuple[float, float]:
        return self.lean * k, self.bob * k


REST = Pose()


@dataclass(frozen=True)
class Clip:
    name: str
    frames: int
    fps: int
    loop: bool


#: Every creature is rendered with the same clip list, so the renderer can play
#: any of them on anything without a per-creature table.
CLIPS: list[Clip] = [
    Clip("idle", 4, 6, True),
    Clip("walk", 6, 10, True),
    Clip("attack", 5, 14, False),
    Clip("hurt", 2, 12, False),
    Clip("die", 5, 10, False),
]

FRAME_COUNT = sum(c.frames for c in CLIPS)


def _ease(t: float) -> float:
    """Smooth 0..1, used so a windup does not read as a linear slide."""
    return t * t * (3 - 2 * t)


def pose_for(clip: str, frame: int, frames: int) -> Pose:
    """The pose a given clip holds at a given frame.

    Written as explicit key positions rather than curves: at four to six frames
    a clip, every frame is a keyframe, and a designer reading this should be
    able to see the silhouette each one makes.
    """
    t = frame / max(1, frames - 1) if frames > 1 else 0.0

    if clip == "idle":
        # A slow breath, with the head trailing the chest by a beat.
        phase = math.sin(math.tau * frame / frames)
        return Pose(bob=-phase * 1.2, head=-phase * 0.6, flap=phase * 0.35,
                    sway=phase, pulse=phase, spin=t, squash=1 + phase * 0.012)

    if clip == "walk":
        phase = math.tau * frame / frames
        stride = math.sin(phase)
        return Pose(
            bob=-abs(math.cos(phase)) * 1.8,
            lean=1.2,
            front_arm=-stride * 0.55, back_arm=stride * 0.55,
            front_leg=stride * 0.85, back_leg=-stride * 0.85,
            head=-abs(math.cos(phase)) * 0.7,
            flap=math.sin(phase), sway=stride, spin=t, pulse=stride,
        )

    if clip == "attack":
        # frames: 0 gather, 1 wind back, 2 strike, 3 follow through, 4 recover
        if t < 0.45:
            k = _ease(t / 0.45)
            return Pose(lean=-3.2 * k, bob=-1.4 * k,
                        front_arm=-1.05 * k, back_arm=0.5 * k,
                        head=-0.8 * k, flap=-k, sway=-k, spin=t, pulse=-k)
        k = _ease((t - 0.45) / 0.55)
        return Pose(lean=-3.2 + 9.5 * k, bob=-1.4 + 2.2 * k,
                    front_arm=-1.05 + 2.05 * k, back_arm=0.5 - 0.9 * k,
                    head=-0.8 + 1.6 * k, flap=1 - 2 * k, sway=-1 + 2 * k,
                    spin=t, pulse=1 - k, squash=1 + 0.05 * (1 - k))

    if clip == "hurt":
        k = 1 - t
        return Pose(lean=-4.5 * k, bob=-1.0 * k, tilt=-0.06 * k,
                    front_arm=0.35 * k, back_arm=0.35 * k,
                    flash=k, sway=-k, spin=t, pulse=-k, squash=1 - 0.06 * k)

    if clip == "die":
        k = _ease(t)
        return Pose(tilt=-1.35 * k, bob=6.5 * k, lean=-5.5 * k,
                    squash=1 - 0.38 * k, alpha=1 - 0.85 * k,
                    front_arm=0.9 * k, back_arm=0.9 * k,
                    front_leg=0.5 * k, back_leg=-0.5 * k,
                    flap=-k, sway=k, spin=t, pulse=-k)

    return REST

SEAM = hex_to_rgba("#0e0a18")
OUTLINE = hex_to_rgba("#0d0917", 250)


def swing(pivot: tuple[float, float], point: tuple[float, float],
          angle: float) -> tuple[float, float]:
    """Rotates `point` about `pivot`. This is the whole rig: a limb is an
    endpoint swung around a joint, and every walk cycle in the game is two of
    these in counter-phase."""
    if abs(angle) < 1e-5:
        return point
    dx, dy = point[0] - pivot[0], point[1] - pivot[1]
    cos_a, sin_a = math.cos(angle), math.sin(angle)
    return (pivot[0] + dx * cos_a - dy * sin_a, pivot[1] + dx * sin_a + dy * cos_a)


class Forge:
    """Builds one creature, part by part, back to front."""

    def __init__(self, bands: int = BANDS) -> None:
        self.canvas = Canvas(SIZE, SIZE, ART_SCALE)
        self.bands = bands

    def part(self) -> tuple[Canvas, Shaded]:
        c = Canvas(SIZE, SIZE, ART_SCALE)
        return c, Shaded(c, bands=self.bands)

    def add(self, c: Canvas, seam: bool = True) -> None:
        stamp(self.canvas, c, SEAM if seam else None)

    def finish(self, glow: RGBA | None = None, shadow: float = 1.0,
               pose: Pose = REST) -> Canvas:
        self.canvas.outline(OUTLINE, weight=INK_WEIGHT * ART_SCALE)

        # Whole-body transforms land here, after the figure is assembled but
        # before the shadow, so the shadow stays on the ground while the
        # character leans, reels or falls over it.
        body = transform(self.canvas, tilt=pose.tilt, squash=pose.squash,
                         dx=pose.lean, dy=pose.bob, pivot=(MID_X, BASE_Y),
                         flash=pose.flash, alpha=pose.alpha)

        out = Canvas(SIZE, SIZE, ART_SCALE)
        if shadow > 0:
            spread = shadow * (1.0 - 0.35 * min(1.0, abs(pose.tilt)))
            contact_shadow(out, MID_X + pose.lean * 0.4, BASE_Y + 3,
                           22 * spread, 5 * spread)
        out.blit(body)
        if glow:
            out.glow(glow, radius=5, strength=0.42 * pose.alpha)
        return out


# --------------------------------------------------------------------------
@dataclass
class Spec:
    key: str
    archetype: str
    skin: str = "flesh"
    cloth: str = "cloth"
    metal: str = "steel"
    accent: str = "gold"
    scale: float = 1.0
    eye: str = "#ffe9a8"
    horns: int = 0
    wings: str = ""
    tail: str = ""
    weapon: str = ""
    hood: bool = False
    crown: bool = False
    aura: str = ""
    spikes: int = 0
    eyes: int = 2
    build: str = "canine"
    boss: bool = False
    tex: str = ""          # material pattern for the main body


# --------------------------------------------------------------------------
# shared detail passes
# --------------------------------------------------------------------------
def _eyes(c: Canvas, cx: float, cy: float, spread: float, color: RGBA, count: int = 2) -> None:
    """Eyes drawn in marks that survive to the screen.

    One logical pixel is one pixel on a phone at ART_SCALE, so an eye built
    from a 3x3 block of `set` calls - which is what this was - lands as a
    speck, and seventy creatures stared blankly because of it. The hero's
    face was rebuilt out of ellipses for the same reason; this is that lesson
    applied to everything else. A socket to sit in, an almond wider than it
    is tall, a hot core, and a catchlight on the side the key light is on."""
    if count <= 0:
        return
    if count == 1:
        spots = [(cx, cy)]
    elif count == 2:
        spots = [(cx - spread, cy), (cx + spread, cy)]
    elif count == 3:
        spots = [(cx - spread, cy), (cx + spread, cy), (cx, cy - spread * 1.1)]
    else:
        spots = []
        for i in range(count):
            a = math.tau * i / count - 0.4
            spots.append((cx + math.cos(a) * spread * 1.25, cy + math.sin(a) * spread * 0.8))

    # The socket has to contrast with the eye, not merely be dark. Almost
    # every eye here glows, so a near-black ring sets it off - but the green
    # slime's eye is darker than the ring, so it vanished into it and read as
    # two shut lids. It is also the first thing a new player ever fights.
    luma = 0.299 * color[0] + 0.587 * color[1] + 0.114 * color[2]
    bright = luma >= 110
    dark = hex_to_rgba("#100a1c") if bright else mix(color, (255, 255, 255, 255), 0.80)
    lid = hex_to_rgba("#100a1c")
    hot = mix(color, (255, 255, 255, 255), 0.55) if bright else shift(color, -0.28)
    spark = mix(color, (255, 255, 255, 255), 0.88 if bright else 0.70)
    # Sized off the spread the caller asked for, so every archetype keeps its
    # proportions, but never below the two logical pixels it takes to read as
    # a shape rather than a speck. Crowded faces get smaller eyes so four of
    # them do not merge into a band.
    f = 0.58 if count <= 2 else (0.46 if count == 3 else 0.32)
    r = max(1.5, spread * f)
    for x, y in spots:
        # An almond, not a marble. A circle with a dot in it is a goggle; what
        # says "eye" is a shape wider than it is tall with a lid cutting the
        # top of it, and the lid is also what gives a face an expression at a
        # size where there is no room for one.
        c.ellipse(x, y, r * 1.34, r * 0.92, dark)
        c.ellipse(x, y + r * 0.08, r * 1.06, r * 0.58, color)
        c.ellipse(x + r * 0.14, y + r * 0.10, r * 0.44, r * 0.40, hot)
        c.ellipse(x - r * 0.40, y - r * 0.18, r * 0.22, r * 0.19, spark)
        # The lid rides above the eye, not across it. Drawn through the iris
        # it closes the eye instead of framing it, and seventy creatures
        # looked half asleep.
        c.line(x - r * 1.10, y - r * 0.80, x + r * 1.00, y - r * 0.96, lid, weight=1.2)


def _horn_pair(c: Canvas, s: Shaded, cx: float, cy: float, spread: float,
               length: float, m: Ramp, sweep: float = 0.55) -> None:
    for side in (-1, 1):
        x, y = cx + side * spread, cy
        w = length * 0.42
        segs = 5
        for i in range(segs):
            t = i / segs
            nt = (i + 1) / segs
            x0 = x + side * sweep * length * (t ** 1.4)
            y0 = y - length * t
            x1 = x + side * sweep * length * (nt ** 1.4)
            y1 = y - length * nt
            s.capsule(x0, y0, x1, y1, w * (1 - t * 0.75), w * (1 - nt * 0.8), m)


def _wing_pair(c: Canvas, s: Shaded, cx: float, cy: float, span: float,
               style: str, m: Ramp, accent: Ramp | None = None) -> None:
    for side in (-1, 1):
        if style == "bat":
            # membrane between fingers, then the fingers on top
            pts = [(cx, cy),
                   (cx + side * span, cy - span * 0.62),
                   (cx + side * span * 1.02, cy - span * 0.06),
                   (cx + side * span * 0.72, cy + span * 0.34),
                   (cx + side * span * 0.34, cy + span * 0.20)]
            s.slab(pts, m, normal=(side * 0.32, -0.28, 0.9), edge_light=False)
            for k in range(4):
                t = k / 3
                s.capsule(cx, cy,
                          cx + side * span * (0.55 + 0.47 * t),
                          cy - span * 0.58 + span * 0.9 * t,
                          3.2, 1.4, m.recolour(shift(m.base, -0.26)))
        elif style == "feather":
            for row in range(5):
                t = row / 4
                ln = span * (1.0 - t * 0.42)
                yy = cy - span * 0.30 + row * span * 0.17
                s.capsule(cx + side * 3, yy, cx + side * ln, yy + span * 0.22 * t + 3,
                          7.5 - row * 0.9, 2.6, m)
        elif style == "insect":
            pts = [(cx, cy), (cx + side * span * 0.95, cy - span * 0.38),
                   (cx + side * span * 0.80, cy + span * 0.24)]
            s.slab(pts, m, normal=(side * 0.2, -0.2, 0.95), edge_light=False)
            if accent:
                s.capsule(cx, cy, cx + side * span * 0.85, cy - span * 0.22, 2.2, 1.2, accent)


def _spine_row(c: Canvas, s: Shaded, x0: float, y0: float, x1: float, y1: float,
               count: int, height: float, m: Ramp) -> None:
    for i in range(count):
        t = (i + 0.5) / count
        x = x0 + (x1 - x0) * t
        y = y0 + (y1 - y0) * t
        h = height * (0.55 + 0.45 * math.sin(math.pi * t))
        s.cone(x, y, h * 0.62, h, m)


def _cloth_folds(c: Canvas, x: int, y: int, w: int, h: int, m: Ramp, count: int = 3) -> None:
    """Folds that hang, so a robe reads as fabric instead of corrugated board.

    Equally spaced full-height verticals of equal strength are a comb: the
    eye reads repetition, which is the one thing cloth never does. Real folds
    are gathered where the garment is held and fan out to the hem, they start
    below the gather rather than at it, and no two are the same depth.
    """
    cx = x + w * 0.5
    for i in range(count):
        t = (i + 0.5) / count - 0.5                 # -0.5 .. 0.5 across the hem
        x0 = cx + t * w * 0.42                      # gathered at the waist
        x1 = cx + t * w * 0.96                      # fanned at the hem
        # A fixed, repeatable wobble: depth and start vary per fold so the
        # set reads as cloth rather than as a ruler.
        var = ((i * 7919) % 11) / 10.0
        y0 = y + h * (0.10 + 0.16 * var)
        strength = 0.26 + 0.2 * var
        c.line(x0, y0, x1, y + h, m.deep, weight=1.3)
        c.line(x0 + 1.2, y0, x1 + 1.4, y + h, m.light, weight=1.0)
        for yy in range(int(y0), int(y + h)):
            u = (yy - y0) / max(1.0, y + h - y0)
            fx = x0 + (x1 - x0) * u
            c.blend(fx, yy, m.deep, strength)


# --------------------------------------------------------------------------
# weapons
# --------------------------------------------------------------------------
def paint_weapon(c: Canvas, s: Shaded, kind: str, hx: float, hy: float,
                 metal_name: str = "steel", accent_name: str = "gold", scale: float = 1.0) -> None:
    m, acc, wood = mat(metal_name), mat(accent_name), mat("wood")
    k = scale

    if kind == "club":
        kind = "mace"

    if kind == "sword":
        s.capsule(hx - 5 * k, hy + 7 * k, hx + 2 * k, hy - 2 * k, 5.5 * k, 4.5 * k, wood)
        s.sphere(hx - 6 * k, hy + 8 * k, 3.4 * k, 3.4 * k, acc)
        s.slab([(hx - 8 * k, hy - 2 * k), (hx + 8 * k, hy - 7 * k),
                (hx + 9 * k, hy - 3 * k), (hx - 7 * k, hy + 2 * k)], acc, normal=(-0.2, -0.5, 0.85))
        s.blade(hx + 3 * k, hy - 4 * k, hx + 25 * k, hy - 32 * k, 9.5 * k, m, taper=0.5)
    elif kind == "axe":
        # A bit arcs, and it sits at the top of the haft. Four straight points
        # halfway down the shaft gave a grey trapezoid beside a stick - two
        # objects, neither of them an axe. The cutting edge sweeps between a
        # horn at each end, which is the whole silhouette.
        s.capsule(hx - 5 * k, hy + 10 * k, hx + 8 * k, hy - 20 * k, 5.5 * k, 4.2 * k, wood)
        # A wedge with a horn at each end, not a half-disc: swept as a true
        # arc the bit came out a rounded paddle and the thing read as a
        # shovel. It is narrow where it meets the haft, flares to the cutting
        # edge, and the edge bulges only slightly between the two horns.
        ax = hx + 5.5 * k
        top, bot = hy - 24 * k, hy - 5 * k
        # Taller than it is deep. At seventeen units out and fourteen tall the
        # bit was wider than the edge was long, which is a paddle - the one
        # proportion that separates an axe from a shovel.
        mid = (top + bot) * 0.5
        s.slab([(ax, top + 3 * k), (ax + 5 * k, top), (ax + 10 * k, top + 2.5 * k),
                (ax + 11.5 * k, mid), (ax + 10 * k, bot - 2.5 * k),
                (ax + 4.5 * k, bot), (ax, bot - 3 * k)],
               m, normal=(0.3, -0.35, 0.88))
        s.slab([(ax, top + 3 * k), (ax + 5 * k, top + 1.6 * k),
                (ax + 5.5 * k, bot - 1.6 * k), (ax, bot - 3 * k)],
               m.recolour(shift(m.base, -0.24)),
               normal=(0.1, -0.2, 0.97), edge_light=False)
        s.capsule(ax - 0.5 * k, top + 3.5 * k, ax - 0.5 * k, bot - 3.5 * k,
                  4.2 * k, 4.2 * k, acc)
    elif kind == "mace":
        s.capsule(hx - 4 * k, hy + 9 * k, hx + 6 * k, hy - 15 * k, 5.2 * k, 4.4 * k, wood)
        cx, cy = hx + 8 * k, hy - 21 * k
        # Studs first, then the head over them, so each spike reads as sunk
        # into the ball rather than pasted on top of it.
        for i in range(8):
            a = math.tau * i / 8 + 0.2
            s.capsule(cx + math.cos(a) * 6 * k, cy + math.sin(a) * 6 * k,
                      cx + math.cos(a) * 13 * k, cy + math.sin(a) * 13 * k,
                      5.0 * k, 1.6 * k, acc)
        s.sphere(cx, cy, 9.5 * k, 9.5 * k, m)
    elif kind == "dagger":
        s.capsule(hx - 3 * k, hy + 5 * k, hx + 1 * k, hy, 4.8 * k, 4.0 * k, wood)
        s.slab([(hx - 5 * k, hy - 1 * k), (hx + 5 * k, hy - 4 * k),
                (hx + 6 * k, hy - 1 * k), (hx - 4 * k, hy + 2 * k)], acc, normal=(-0.2, -0.5, 0.85))
        s.blade(hx + 2 * k, hy - 2 * k, hx + 13 * k, hy - 16 * k, 7.5 * k, m, taper=0.45)
    elif kind == "spear":
        s.capsule(hx - 8 * k, hy + 14 * k, hx + 12 * k, hy - 26 * k, 4.6 * k, 3.8 * k, wood)
        s.capsule(hx + 9 * k, hy - 20 * k, hx + 11 * k, hy - 25 * k, 6.0 * k, 6.0 * k, acc)
        s.blade(hx + 11 * k, hy - 24 * k, hx + 18 * k, hy - 39 * k, 9.0 * k, m, taper=0.75)
    elif kind == "bow":
        for side in (-1, 1):
            for seg in range(4):
                t0, t1 = seg / 4, (seg + 1) / 4
                a0 = math.pi * 0.5 * t0
                a1 = math.pi * 0.5 * t1
                s.capsule(hx + 2 * k + math.sin(a0) * 7 * k, hy + side * math.cos(a0) * -22 * k,
                          hx + 2 * k + math.sin(a1) * 7 * k, hy + side * math.cos(a1) * -22 * k,
                          4.4 * k - seg * 0.5, 3.8 * k - seg * 0.5, wood)
        for yy in range(int(hy - 22 * k), int(hy + 22 * k)):
            c.set(int(hx + 2 * k), yy, hex_to_rgba("#efe6d2"))
        s.capsule(hx, hy - 4 * k, hx + 4 * k, hy + 4 * k, 6.5 * k, 6.5 * k, acc)
    elif kind == "staff":
        s.capsule(hx - 6 * k, hy + 14 * k, hx + 6 * k, hy - 26 * k, 5.0 * k, 4.2 * k, wood)
        for i in range(7):
            a = math.tau * i / 7
            s.capsule(hx + 6 * k + math.cos(a) * 8 * k, hy - 30 * k + math.sin(a) * 8 * k,
                      hx + 6 * k + math.cos(a) * 6 * k, hy - 30 * k + math.sin(a) * 6 * k,
                      3.4 * k, 2.4 * k, acc)
        s.sphere(hx + 6 * k, hy - 30 * k, 7.5 * k, 7.5 * k, mat("arcane"), bias=0.2)
    elif kind == "claw":
        for i in range(3):
            s.capsule(hx, hy + i * 4 * k - 4 * k, hx + 12 * k, hy + i * 5 * k - 11 * k,
                      4.0 * k, 1.2 * k, mat("bone"))
    elif kind == "scythe":
        s.capsule(hx - 6 * k, hy + 14 * k, hx + 8 * k, hy - 28 * k, 5.2 * k, 4.4 * k, wood)
        for seg in range(6):
            t0, t1 = seg / 6, (seg + 1) / 6
            a0 = math.pi * (0.06 + 0.52 * t0)
            a1 = math.pi * (0.06 + 0.52 * t1)
            s.capsule(hx + 8 * k + math.cos(a0) * 24 * k - 12 * k, hy - 28 * k + math.sin(a0) * 13 * k,
                      hx + 8 * k + math.cos(a1) * 24 * k - 12 * k, hy - 28 * k + math.sin(a1) * 13 * k,
                      8.0 * k - seg * 1.1, 7.0 * k - seg * 1.1, m)


# --------------------------------------------------------------------------
# the hero
# --------------------------------------------------------------------------
@dataclass
class HeroTier:
    key: str
    cloth: str           # the tunic or robe
    metal: str
    accent: str
    cape: float
    plate: bool
    helm: str            # "" | "circlet" | "helm" | "great"
    glow: str = ""
    pauldron: float = 0.0
    trouser: str = "trouser"
    boot: str = "boot"


#: Each tier dresses in four separated values - tunic, trousers, boots and one
#: bright metal - rather than in one material repeated. The hero is on screen
#: every second of the game at about ninety pixels tall, which is small enough
#: that hue barely registers: what the eye has to work with is the step from
#: one value to the next, and there was none.
HERO_TIERS: list[HeroTier] = [
    HeroTier("novice", "tunic", "iron", "bronze", 0.0, False, "", pauldron=0.0),
    HeroTier("adventurer", "cloth", "steel", "bronze", 0.5, False, "circlet",
             pauldron=0.6, trouser="leather"),
    HeroTier("knight", "obsidian", "steel", "gold", 0.9, True, "helm",
             pauldron=1.0, trouser="shadow"),
    HeroTier("champion", "obsidian", "gold", "arcane", 1.0, True, "great",
             glow="arcane", pauldron=1.25, trouser="shadow"),
]


#: Joint positions the hero is built around. Shared with the weapon layer so
#: the blade tracks the hand through every frame instead of floating beside it.
HERO_SHOULDER = (MID_X + 7.0, 41.0)
HERO_HAND_REST = (MID_X + 19.0, 46.0)

def hero_hand(pose: Pose) -> tuple[float, float]:
    return swing(HERO_SHOULDER, HERO_HAND_REST, pose.front_arm)


def _cowl(c, s, cm, head_cy: float, k: float, drop: float) -> None:
    """A hood, and the dark the face sits in.

    The opening needs a lit rim. Without one the cowl is a hole punched in a
    sheet of cloth: the eye reads a flat silhouette with a black oval on it
    rather than a head set back inside a hood.
    """
    s.sphere(MID_X, head_cy - 1, 10.4 * k, 11 * k, cm)
    s.slab([(MID_X - 10.4 * k, head_cy), (MID_X + 10.4 * k, head_cy),
            (MID_X + 11.4 * k, head_cy + drop * k), (MID_X - 11.4 * k, head_cy + (drop - 1) * k)],
           cm, normal=(-0.2, 0.1, 0.97))
    # The face is in shadow, not cut out of the sprite. Setting a flat near
    # black over the opening - which is what this did - paints a hole: no
    # form, no light, and at a distance the figure reads as a cone with a
    # bite taken out of it. Darkening what is already there keeps the head's
    # own shading underneath, so a brow, a cheek and a jaw still turn in the
    # dark, and the opening is an upright oval because a face is taller than
    # it is wide. The lit rim goes on the upper left arc only - a thickness
    # catches the key light on the side the key light is on, and ringing the
    # whole opening is what made it read as a porthole.
    inside = mix(shift(cm.base, -0.8), hex_to_rgba("#0b0714"), 0.82)
    rim = shift(cm.base, 0.34)
    rx, ry = 4.4 * k, 5.4 * k
    ox, oy = MID_X + 2.2, head_cy + 1
    for yy in range(int(oy - ry * 1.5), int(oy + ry * 1.5) + 1):
        for xx in range(int(ox - rx * 1.5), int(ox + rx * 1.5) + 1):
            if not c.get(xx, yy)[3]:
                continue
            d = (xx - ox) ** 2 / rx ** 2 + (yy - oy) ** 2 / ry ** 2
            if d < 1:
                # Deepest at the top of the opening, where the cowl overhangs,
                # easing toward the chin so the jaw stays part of the figure.
                t = 0.97 - 0.22 * max(0.0, (yy - oy) / ry)
                c.blend(xx, yy, inside, t)
            elif d < 1.42 and (xx - ox) + (yy - oy) < 0:
                c.blend(xx, yy, rim, 0.85)


def paint_hero(tier: HeroTier, pose: Pose = REST) -> Canvas:
    """The player character.

    Hand-tuned rather than generated from an archetype: it is on screen every
    second of the game, so silhouette, face and the readability of each gear
    tier matter more here than anywhere else.

    Proportions are roughly five heads tall - taller than the stubby chibi a
    naive limb layout produces, short enough that a 16px head still has room
    for a readable face.
    """
    f = Forge()
    skin = mat("flesh")
    cloth = mat(tier.cloth)
    metal = mat(tier.metal)
    accent = mat(tier.accent)
    leather = mat("leather")
    trouser = mat(tier.trouser)
    boot = mat(tier.boot)
    hair = ramp("#2e1c0c")

    head_cy = 25
    neck_y = 35
    shoulder_y = 39
    waist_y = 55
    hip_y = 60
    knee_y = 73
    foot_y = BASE_Y - 3

    # -- cape (behind everything) -----------------------------------------
    if tier.cape > 0:
        c, s = f.part()
        spread = 8 + 9 * tier.cape
        drop = foot_y - 4 if tier.cape > 0.8 else waist_y + 12
        s.slab([(MID_X - 2, shoulder_y - 5), (MID_X + 5, shoulder_y - 4),
                (MID_X - 1, drop), (MID_X - spread, drop - 4),
                (MID_X - spread + 3, shoulder_y + 2)],
               accent, normal=(-0.45, -0.15, 0.88), edge_light=False)
        _cloth_folds(c, MID_X - spread + 2, shoulder_y, spread, drop - shoulder_y, accent, 3)
        f.add(c, seam=False)

    # -- back arm ----------------------------------------------------------
    back_shoulder = (MID_X - 6.0, shoulder_y + 2.0)
    back_elbow = swing(back_shoulder, (MID_X - 11.0, waist_y - 1.0), pose.back_arm)
    back_hand = swing(back_shoulder, (MID_X - 12.0, waist_y + 8.0), pose.back_arm)
    c, s = f.part()
    # Darkened, because it is behind the body - but only by enough to sit
    # back. At -0.24 against a torso of the same family it disappeared into
    # the silhouette and the hero looked one-armed.
    back = skin.recolour(shift(skin.base, -0.15))
    s.capsule(back_shoulder[0], back_shoulder[1], back_elbow[0], back_elbow[1], 9, 7, back)
    s.sphere(back_elbow[0], back_elbow[1], 3.8, 3.8, back)
    s.capsule(back_elbow[0], back_elbow[1], back_hand[0], back_hand[1], 7, 6, back)
    s.sphere(back_hand[0], back_hand[1] + 1, 4.0, 4.0, boot.recolour(shift(boot.base, 0.05)))
    f.add(c)

    # -- legs --------------------------------------------------------------
    # Each leg is a hip pivot with the knee and foot swung around it, so a
    # stride is one angle per side in counter-phase rather than a second rig.
    legs = [(-6, pose.back_leg), (5, pose.front_leg)]

    def leg_points(off: float, angle: float):
        hip = (MID_X + off * 0.6, hip_y - 2.0)
        knee = swing(hip, (MID_X + off, knee_y), angle)
        foot = swing(hip, (MID_X + off, foot_y - 3.0), angle)
        return hip, knee, foot

    c, s = f.part()
    for off, angle in legs:
        hip, knee, foot = leg_points(off, angle)
        s.capsule(hip[0], hip[1], knee[0], knee[1], 12, 10, trouser)
        s.sphere(knee[0], knee[1], 5.0, 5.0, trouser)
        s.capsule(knee[0], knee[1], foot[0], foot[1], 10, 8, trouser)
    f.add(c)

    c, s = f.part()
    for off, angle in legs:
        hip, knee, foot = leg_points(off, angle)
        if tier.plate:
            # greaves cover the shin only, so the cloth above still reads
            s.capsule(knee[0], knee[1] - 1, foot[0], foot[1], 11, 9, metal)
            s.capsule(hip[0], hip[1] + 3, hip[0], hip[1] + 8, 12, 11, metal)
        s.capsule(foot[0] - 1, foot[1] - 4, foot[0] + 3, foot[1] + 3, 10.5, 9, boot)
        # A cuff where the boot meets the leg. Without it a leg is one
        # tapering slab from hip to floor and the eye has nothing to read the
        # joint against. A matching band at the knee was tried and removed: at
        # this size a disc that wide across the trouser reads as a fringe,
        # not a joint.
        s.slab([(foot[0] - 4, foot[1] + 2), (foot[0] + 6, foot[1] + 2),
                (foot[0] + 6, foot[1] + 6), (foot[0] - 4, foot[1] + 6)],
               boot.recolour(shift(boot.base, -0.30)), normal=(0, -0.3, 0.95), edge_light=False)
    f.add(c)

    # -- torso -------------------------------------------------------------
    c, s = f.part()
    s.capsule(MID_X, shoulder_y - 1, MID_X - 1, waist_y, 23, 15, cloth)
    s.capsule(MID_X - 1, waist_y, MID_X - 1, hip_y + 2, 15, 17, cloth)
    f.add(c)

    if tier.plate:
        c, s = f.part()
        s.slab([(MID_X - 11, shoulder_y - 2), (MID_X, shoulder_y - 4),
                (MID_X, waist_y - 1), (MID_X - 9, waist_y - 2)],
               metal, normal=(-0.55, -0.35, 0.76))
        s.slab([(MID_X, shoulder_y - 4), (MID_X + 11, shoulder_y - 1),
                (MID_X + 9, waist_y - 1), (MID_X, waist_y - 1)],
               metal, normal=(0.35, -0.35, 0.87))
        texture(c, "metal", metal, seed=seed_of(tier.key, "plate") & 255, density=0.45)
        f.add(c)
        c, s = f.part()
        for i in range(2):
            yy = waist_y + 1 + i * 4
            s.capsule(MID_X - 7, yy, MID_X + 7, yy, 5, 5, metal.recolour(shift(metal.base, -0.12)))
        f.add(c)
    else:
        # Baldric and belt. Both were seven units across a torso twenty-three
        # wide, so the strap covered a third of the chest and the tunic under
        # it never showed: the whole figure read as the strap's colour.
        c, s = f.part()
        s.capsule(MID_X - 10, shoulder_y, MID_X + 8, waist_y + 1, 3.6, 3.6, leather)
        s.capsule(MID_X - 11, waist_y + 2, MID_X + 11, waist_y + 2, 5, 5, leather)
        f.add(c)

    # belt buckle - small, and the only bright note on the torso
    c, s = f.part()
    s.slab([(MID_X - 2.2, waist_y + 0.5), (MID_X + 2.2, waist_y + 0.5),
            (MID_X + 2.2, waist_y + 4), (MID_X - 2.2, waist_y + 4)],
           accent, normal=(-0.2, -0.3, 0.93))
    f.add(c)

    # -- front arm ---------------------------------------------------------
    elbow = swing(HERO_SHOULDER, (MID_X + 14.0, waist_y - 7.0), pose.front_arm)
    hand = hero_hand(pose)
    c, s = f.part()
    s.capsule(HERO_SHOULDER[0], HERO_SHOULDER[1] + 2, elbow[0], elbow[1], 11, 8, skin)
    s.sphere(elbow[0], elbow[1], 4.2, 4.2, skin)
    s.capsule(elbow[0], elbow[1], hand[0] - 1, hand[1], 8, 6.5, skin)
    # A sleeve over the upper arm. Bare from shoulder to hilt, the arm was one
    # tan club the same value as the face, and the eye read the hand as part
    # of the head's mass rather than as the thing holding the weapon.
    sx, sy = HERO_SHOULDER
    s.capsule(sx - 1, sy + 1, sx + (elbow[0] - sx) * 0.52, sy + (elbow[1] - sy) * 0.52 + 1,
              12.5, 10, cloth)
    f.add(c)

    # Gauntlet / glove: the weapon needs something to sit in. Sized to the
    # wrist rather than larger than it - at 5.2 against a forearm of 7 it read
    # as a ball on the end of a stick - and given a cuff, which is what says
    # "glove" instead of "fist".
    c, s = f.part()
    s.sphere(hand[0] - 1, hand[1] + 1, 4.4, 4.4, metal if tier.plate else leather)
    s.capsule(hand[0] - 3, hand[1] - 2, hand[0] + 1, hand[1] - 2, 7, 4,
              (metal if tier.plate else leather).recolour(
                       shift((metal if tier.plate else leather).base, -0.2)))
    f.add(c)

    # -- pauldrons ---------------------------------------------------------
    if tier.pauldron > 0:
        c, s = f.part()
        for side, size in ((-1, 0.88), (1, 1.0)):
            px = MID_X + side * (10.5 + tier.pauldron * 0.8)
            r = (5.8 + 2.2 * tier.pauldron) * size
            # A flattened cap plus a smaller skirt plate reads as layered
            # armour; a single sphere reads as a ball balanced on the shoulder.
            s.sphere(px, shoulder_y - 1, r, r * 0.62, metal)
            s.slab([(px - r * 0.95, shoulder_y + 1), (px + r * 0.95, shoulder_y + 1),
                    (px + r * 0.68, shoulder_y + 5), (px - r * 0.68, shoulder_y + 5)],
                   metal.recolour(shift(metal.base, -0.12)), normal=(side * 0.3, 0.25, 0.92))
            s.capsule(px - r * 0.8, shoulder_y + 5, px + r * 0.8, shoulder_y + 5, 3, 3, accent)
        f.add(c)

    # -- neck and head -----------------------------------------------------
    head_cy = round(head_cy + pose.head)
    c, s = f.part()
    s.capsule(MID_X + 1, neck_y - 3 + pose.head, MID_X + 1, neck_y + 3, 8, 8, skin)
    f.add(c)

    c, s = f.part()
    s.sphere(MID_X + 1, head_cy, 9.5, 10.5, skin)
    s.sphere(MID_X + 7, head_cy + 3, 4.0, 3.4, skin, bias=0.08)
    f.add(c)

    if tier.helm in ("", "circlet"):
        c, s = f.part()
        # Swept back and up, clear of the eye line. One dome over the skull
        # read as a bowl helmet; what says hair is a parting, a fringe that
        # breaks over the brow and a few locks with ends to them.
        s.sphere(MID_X - 1, head_cy - 5.5, 9.9, 6.6, hair)
        s.capsule(MID_X - 8, head_cy - 5, MID_X - 9.5, head_cy + 8, 9, 6, hair)
        for i, (ex, drop, lean) in enumerate(((2.5, 4.2, 1.6), (6.5, 3.2, 2.2),
                                              (-4.0, 5.0, -1.2))):
            s.capsule(MID_X + ex, head_cy - 9.5, MID_X + ex + lean, head_cy - 9.5 + drop,
                      4.6 - i * 0.5, 1.6, hair)
        s.capsule(MID_X - 9, head_cy + 2, MID_X - 10.5, head_cy + 9, 5.5, 2.2, hair)
        f.add(c)

    # -- face --------------------------------------------------------------
    # Drawn last, over the head. Every mark here used to be a single logical
    # pixel: at `ART_SCALE` four and `SUPERSAMPLE` two that is one pixel on a
    # phone, so the hero had two specks for eyes and read as a blur with hair
    # on it. A face is the first thing anybody looks at - these are the
    # smallest marks that actually survive to the screen.
    c, _ = f.part()
    ink = hex_to_rgba("#231a2e")
    white = hex_to_rgba("#f2f7ff")
    brow = shift(hair.base, 0.06)
    for ex, scale in ((MID_X + 3.2, 0.88), (MID_X + 8.4, 1.0)):
        # eye: an ink almond, an iris, and a catchlight on the key side
        c.ellipse(ex, head_cy - 0.4, 2.0 * scale, 2.5 * scale, ink)
        c.ellipse(ex + 0.3, head_cy - 0.2, 1.3 * scale, 1.8 * scale, white)
        c.ellipse(ex + 0.5, head_cy, 0.95 * scale, 1.25 * scale, hex_to_rgba("#3b4a74"))
        c.ellipse(ex - 0.3, head_cy - 1.0, 0.55 * scale, 0.6 * scale, white)
        # brow, angled down toward the nose - the whole of the expression
        c.line(ex - 2.0 * scale, head_cy - 3.9, ex + 1.9 * scale, head_cy - 4.4,
               brow, weight=1.4)
    # nose: a shadow down the near side rather than a drawn shape
    c.line(MID_X + 10.2, head_cy + 0.4, MID_X + 10.0, head_cy + 2.6,
           shift(skin.base, -0.30), weight=1.3)
    # mouth, and a touch of warmth under the cheekbone
    c.line(MID_X + 5.2, head_cy + 5.2, MID_X + 8.6, head_cy + 5.0,
           shift(skin.base, -0.44), weight=1.2)
    c.ellipse(MID_X + 7.6, head_cy + 2.6, 2.2, 1.3,
              mix(skin.base, hex_to_rgba("#e0705c"), 0.26))
    f.add(c, seam=False)

    # -- helm --------------------------------------------------------------
    if tier.helm == "circlet":
        c, s = f.part()
        s.capsule(MID_X - 8, head_cy - 6, MID_X + 10, head_cy - 6, 4.5, 4.5, accent)
        s.sphere(MID_X + 2, head_cy - 7, 3.2, 3.2, mat("arcane"), bias=0.25)
        f.add(c)
    elif tier.helm in ("helm", "great"):
        c, s = f.part()
        s.sphere(MID_X + 1, head_cy - 1, 10.5, 10.5, metal)
        s.slab([(MID_X - 9, head_cy - 1), (MID_X + 11, head_cy - 1),
                (MID_X + 10, head_cy + 8), (MID_X - 8, head_cy + 7)],
               metal, normal=(0.1, 0.25, 0.96))
        texture(c, "metal", metal, seed=seed_of(tier.key, "helm") & 255, density=0.5)
        for xx in range(MID_X + 1, MID_X + 11):
            for yy in range(head_cy - 2, head_cy + 1):
                if c.get(xx, yy)[3]:
                    c.set(xx, yy, hex_to_rgba("#0b0716"))
        f.add(c)

        c, s = f.part()
        if tier.helm == "great":
            for side in (-1, 1):
                for k in range(4):
                    t = k / 3
                    s.slab([(MID_X + 1, head_cy - 6 - k * 1.4),
                            (MID_X + 1 + side * (5 + k * 2.2), head_cy - 8 - k * 2.2),
                            (MID_X + 1 + side * (5 + k * 2.2), head_cy - 5 - k * 2.2),
                            (MID_X + 1, head_cy - 3 - k * 1.4)],
                           accent.recolour(accent.at(0.80 - t * 0.24)), normal=(side * 0.4, -0.4, 0.82),
                           edge_light=False)
        else:
            # a plume: a row of tapering blades along the crown, not a cone
            for k in range(7):
                t = k / 6
                h = 9.5 * math.sin(math.pi * (0.15 + 0.75 * t))
                s.capsule(MID_X - 5 + k * 1.7, head_cy - 8,
                          MID_X - 8 + k * 1.7, head_cy - 8 - h, 3.4, 1.6, accent)
        f.add(c)

        c, _ = f.part()
        _eyes(c, MID_X + 6, head_cy - 1, 3.2, hex_to_rgba("#9fe0ff"), 2)
        f.add(c, seam=False)

    return f.finish(glow=mat(tier.glow).base if tier.glow else None, pose=pose)


def hero_weapon(kind: str, metal_name: str = "steel", accent_name: str = "gold",
                pose: Pose = REST) -> Canvas:
    """The held weapon, on its own layer so any base can pair with any tier.

    Posed from the same joints as the hero, then rotated about the grip by the
    arm's own swing, so the blade arcs with the strike instead of sliding
    alongside a moving hand.
    """
    f = Forge()
    c, s = f.part()
    hand = hero_hand(pose)
    paint_weapon(c, s, kind, hand[0] + 1, hand[1] + 6, metal_name, accent_name, 1.0)
    f.add(c, seam=False)

    blade = f.canvas
    if abs(pose.front_arm) > 1e-4:
        blade = transform(blade, tilt=pose.front_arm, pivot=(hand[0], hand[1] + 4))
    posed = transform(blade, dx=pose.lean, dy=pose.bob, tilt=pose.tilt,
                      squash=pose.squash, pivot=(MID_X, BASE_Y),
                      flash=pose.flash, alpha=pose.alpha)
    out = Canvas(SIZE, SIZE, ART_SCALE)
    out.blit(posed)
    return out


# --------------------------------------------------------------------------
# enemy archetypes
# --------------------------------------------------------------------------
def _biped_base(f: Forge, spec: Spec, skin: Ramp, k: float,
                shoulder_y: float, waist_y: float, hip_y: float, foot_y: float,
                pose: Pose = REST, sleeve: Ramp | None = None,
                leg: Ramp | None = None, boot: Ramp | None = None) -> None:
    """Legs and the far arm - shared by every two-legged archetype.

    Both have joints. A limb drawn as one capsule from shoulder to hand, or
    hip to floor, is a stick: it has no elbow and no knee, so it cannot carry
    a pose and reads as a doll's peg however well it is lit.

    The far arm hangs clear of the torso. Tucked at six units from the centre
    it was inside a torso eleven units wide, so every humanoid in the game
    was drawn with two arms and showed one - which reads as a limb missing
    rather than as a limb behind, because a body with nothing on its far side
    has no depth to be behind.
    """
    back = skin.recolour(shift(skin.base, -0.24))
    back_sleeve = (sleeve or skin).recolour(shift((sleeve or skin).base, -0.22))
    shoulder = (MID_X - 10.5 * k, shoulder_y + 2)
    hand = swing(shoulder, (MID_X - 14 * k, waist_y), pose.back_arm)
    elbow = swing(shoulder, (MID_X - 13 * k, (shoulder_y + waist_y) * 0.5), pose.back_arm)
    c, s = f.part()
    s.capsule(shoulder[0], shoulder[1], elbow[0], elbow[1], 9.5 * k, 8 * k,
              back_sleeve if sleeve else back)
    s.sphere(elbow[0], elbow[1], 4 * k, 4 * k, back_sleeve if sleeve else back)
    # The cuff runs most of the forearm, so what clears the body is a sleeve
    # with a hand at the end of it rather than a bare limb the colour of the
    # garment it is hanging beside.
    cuff = (elbow[0] + (hand[0] - elbow[0]) * 0.62, elbow[1] + (hand[1] - elbow[1]) * 0.62)
    s.capsule(elbow[0], elbow[1], cuff[0], cuff[1], 8 * k, 7 * k,
              back_sleeve if sleeve else back)
    s.capsule(cuff[0], cuff[1], hand[0], hand[1], 6.6 * k, 5.8 * k, back)
    s.sphere(hand[0], hand[1] + 0.6 * k, 3.6 * k, 3.4 * k, back)
    f.add(c)

    c, s = f.part()
    thigh = leg or skin
    shoe = boot or skin.recolour(shift(skin.base, -0.2))
    for off, angle in ((-6, pose.back_leg), (5, pose.front_leg)):
        hip = (MID_X + off * k * 0.6, hip_y)
        foot = swing(hip, (MID_X + off * k, foot_y - 3), angle)
        knee = swing(hip, (MID_X + off * k * 0.85, (hip_y + foot_y) * 0.52), angle)
        s.capsule(hip[0], hip[1], knee[0], knee[1], 12.5 * k, 10 * k, thigh)
        s.sphere(knee[0], knee[1], 5 * k, 5 * k, thigh)
        s.capsule(knee[0], knee[1], foot[0], foot[1], 9.5 * k, 8 * k, thigh)
        s.sphere(foot[0] + 1, foot[1] + 2, 6 * k, 3.6 * k, shoe)
    f.add(c)


def paint_humanoid(spec: Spec, pose: Pose = REST) -> Canvas:
    f = Forge()
    k = spec.scale
    skin, cloth, accent = mat(spec.skin), mat(spec.cloth), mat(spec.accent)
    metal = mat(spec.metal)
    armored = spec.metal != "none"
    # Separated values, the lesson the hero learned first. Dressing a figure
    # in one material puts the garment, the belt and the legs at the same
    # brightness as the skin a shade off it, and sixteen enemies came out as
    # a single tan mass with a weapon on it. Hue barely registers at this
    # size; what the eye reads is the step from one value to the next.
    # Shifting one base darker is not separation - it is the same garment
    # twice, and the goblin came out in a brown bodysuit. Temperature is what
    # the eye reads: a warm tunic over cool legs, which is the recipe the
    # hero already proved, with the creature's own cloth mixed in so each
    # one still looks like itself.
    hood_m = cloth.recolour(mix(shift(cloth.base, -0.38),
                              hex_to_rgba("#2b3048"), 0.48))
    trouser = mat("trouser").recolour(mix(mat("trouser").base, cloth.base, 0.26))
    boot_m = mat("boot").recolour(mix(mat("boot").base, cloth.base, 0.2))
    # The robe is a garment, not a colour. The hooded branch used to paint the
    # shoulders, the chest and the skirt with one `cloth`, and because a
    # bandit's cloth is leather and his skin is flesh - the same hue a shade
    # apart - the whole figure came out as one tan bag with a knife. The
    # skirt is the biggest surface on a robed figure, so it takes the cool,
    # darker value and the chest keeps the creature's own: warm over cool,
    # which is the recipe the hero already proved.
    skirt_m = cloth.recolour(mix(shift(cloth.base, -0.26),
                                 hex_to_rgba("#39406b"), 0.34))

    shoulder_y, waist_y, hip_y = 42 * k + 6, 58 * k + 4, 62 * k + 4
    foot_y = BASE_Y - 3
    head_cy = shoulder_y - 13 * k

    if spec.wings:
        c, s = f.part()
        wm = mat(spec.cloth if spec.wings == "feather" else "chitin")
        _wing_pair(c, s, MID_X, shoulder_y + 2 - pose.flap * 4, 30 * k, spec.wings, wm, accent)
        f.add(c, seam=False)

    _biped_base(f, spec, skin, k, shoulder_y, waist_y, hip_y, foot_y, pose,
                sleeve=cloth, leg=skin if spec.hood else trouser, boot=boot_m)

    # robe or trousers
    c, s = f.part()
    if spec.hood:
        # A robed figure, not a tent. The old silhouette was one trapezoid
        # from the crown to the floor with a hole punched where the face goes:
        # no shoulders, no waist, nothing to say there is a body inside it.
        # Shoulders carry the garment, it draws in at the waist, and it flares
        # from the hips - which is what cloth hanging off a person does.
        s.capsule(MID_X - 13 * k, shoulder_y + 3, MID_X + 13 * k, shoulder_y + 3,
                  15 * k, 13 * k, cloth)                                   # shoulders
        s.slab([(MID_X - 12 * k, shoulder_y + 4), (MID_X + 12 * k, shoulder_y + 4),
                (MID_X + 9 * k, waist_y), (MID_X - 9 * k, waist_y)],
               cloth, normal=(-0.3, -0.25, 0.92))                          # chest to waist
        s.slab([(MID_X - 9 * k, waist_y), (MID_X + 9 * k, waist_y),
                (MID_X + 17 * k, foot_y + 1), (MID_X - 17 * k, foot_y + 1)],
               skirt_m, normal=(-0.2, -0.15, 0.97))                        # the skirt
        _cloth_folds(c, int(MID_X - 15 * k), int(waist_y - 2),
                     int(30 * k), int(foot_y - waist_y + 2), skirt_m, 5)
        # A sash at the waist: the one horizontal in a column of verticals,
        # and what makes the draw-in read as a waist rather than a crease.
        s.capsule(MID_X - 9 * k, waist_y - 1, MID_X + 9 * k, waist_y - 1,
                  6 * k, 5 * k, boot_m)
        s.sphere(MID_X + 1, waist_y - 1, 2.4 * k, 2.1 * k, accent)         # buckle
    else:
        # A torso tapers. One capsule of constant width from the shoulders to
        # the hips is a bib: it has no waist, so the figure reads as a board
        # with a head on it whatever colour the board is.
        s.capsule(MID_X - 10 * k, shoulder_y + 1, MID_X + 10 * k, shoulder_y + 1,
                  13 * k, 12 * k, cloth)                                    # shoulders
        s.slab([(MID_X - 11.5 * k, shoulder_y + 1), (MID_X + 11.5 * k, shoulder_y + 1),
                (MID_X + 8.5 * k, waist_y), (MID_X - 8.5 * k, waist_y)],
               cloth, normal=(-0.3, -0.25, 0.92))                           # chest to waist
        s.capsule(MID_X, waist_y - 1, MID_X, hip_y + 1, 17 * k, 16 * k, trouser)
        s.capsule(MID_X - 9 * k, waist_y - 1, MID_X + 9 * k, waist_y - 1,
                  5.5 * k, 4.5 * k, boot_m)                                 # belt
        s.sphere(MID_X + 1, waist_y - 1, 2.6 * k, 2.2 * k, accent)          # buckle
    f.add(c)

    if armored:
        c, s = f.part()
        s.slab([(MID_X - 11 * k, shoulder_y - 1), (MID_X, shoulder_y - 3),
                (MID_X, waist_y), (MID_X - 9 * k, waist_y)], metal, normal=(-0.5, -0.35, 0.79))
        s.slab([(MID_X, shoulder_y - 3), (MID_X + 11 * k, shoulder_y),
                (MID_X + 9 * k, waist_y), (MID_X, waist_y)], metal, normal=(0.35, -0.35, 0.87))
        texture(c, "metal", metal, seed=seed_of(spec.key) & 255, density=0.45)
        f.add(c)
        c, s = f.part()
        for side in (-1, 1):
            px = MID_X + side * 11 * k
            s.sphere(px, shoulder_y - 1, 6.4 * k, 4.2 * k, metal)
        f.add(c)

    # front arm + weapon hand
    front_shoulder = (MID_X + 7 * k, shoulder_y + 2)
    hand = swing(front_shoulder, (MID_X + 18.0 * k, waist_y - 8 * k), pose.front_arm)
    elbow = swing(front_shoulder, (MID_X + 13.0 * k, waist_y - 10 * k), pose.front_arm)
    c, s = f.part()
    # The near arm had no elbow either - the one thing _biped_base was written
    # to stop. A sleeve over the upper half puts the garment on the arm that
    # is nearest the camera, which is where the eye looks first.
    s.capsule(front_shoulder[0], front_shoulder[1], elbow[0], elbow[1], 11 * k, 8.5 * k, cloth)
    s.sphere(elbow[0], elbow[1], 4.3 * k, 4.3 * k, skin)
    s.capsule(elbow[0], elbow[1], hand[0], hand[1], 8.5 * k, 6.5 * k, skin)
    f.add(c)

    # head
    head_cy = head_cy + pose.head
    c, s = f.part()
    s.capsule(MID_X + 1, head_cy + 9 * k, MID_X + 1, head_cy + 13 * k, 8 * k, 8 * k, skin)
    s.sphere(MID_X + 1, head_cy, 9.5 * k, 10.5 * k, skin)
    s.sphere(MID_X + 7 * k, head_cy + 3 * k, 4.2 * k, 3.6 * k, skin, bias=0.08)
    f.add(c)

    if spec.hood:
        c, s = f.part()
        _cowl(c, s, hood_m, head_cy, k, 8)
        f.add(c)
        c, _ = f.part()
        # The only feature in the dark, so they have to carry the face: bright,
        # and with a halo so they read as lit rather than painted on.
        # Inside the opening, not across the face. The eyes are drawn on
        # their own part and composited over the cowl, so nothing clips them:
        # at the spread this used they were half again as wide as the hole
        # they were meant to be looking out of, and the figure read as a
        # snout. Saturated rather than washed toward white - the glow is what
        # carries an eye in the dark, and a pale one has nothing left to glow.
        _eyes(c, MID_X + 2.2, head_cy + 0.6, 2.2 * k,
              mix(hex_to_rgba(spec.eye), (255, 255, 255, 255), 0.2), spec.eyes)
        c.glow(hex_to_rgba(spec.eye), radius=2, strength=0.5)
        f.add(c, seam=False)
    else:
        c, s = f.part()
        hair = ramp("#33200f")
        s.sphere(MID_X - 1, head_cy - 5 * k, 9.8 * k, 6.2 * k, hair)
        s.capsule(MID_X - 8 * k, head_cy - 4 * k, MID_X - 9 * k, head_cy + 8 * k, 8 * k, 6 * k, hair)
        f.add(c)
        c, _ = f.part()
        _eyes(c, MID_X + 3.5 * k, head_cy, 2.6 * k, hex_to_rgba(spec.eye), spec.eyes)
        f.add(c, seam=False)

    if spec.horns:
        c, s = f.part()
        _horn_pair(c, s, MID_X + 1, head_cy - 6 * k, 6 * k, 13 * k, mat("bone"))
        f.add(c)

    if spec.crown:
        c, s = f.part()
        s.capsule(MID_X - 9 * k, head_cy - 9 * k, MID_X + 11 * k, head_cy - 9 * k, 5, 5, mat("gold"))
        for i in range(5):
            s.cone(MID_X - 8 * k + i * 5 * k, head_cy - 10 * k, 4.5, 7.5, mat("gold"))
        f.add(c)

    if spec.weapon:
        c, s = f.part()
        paint_weapon(c, s, spec.weapon, hand[0], hand[1], spec.metal if armored else "iron",
                     spec.accent, k * 0.9)
        if abs(pose.front_arm) > 1e-4:
            c = transform(c, tilt=pose.front_arm, pivot=hand)
        f.add(c)

    return f.finish(glow=mat(spec.aura).base if spec.aura else None, shadow=k, pose=pose)


def _quad_leg(s, hip: tuple[float, float], foot_y: float, kind: str,
              k: float, up_w: float, lo_w: float, m: Ramp, angle: float,
              paw: Ramp) -> tuple[float, float]:
    """One leg of a four-legged animal, as a chain of placed joints.

    A leg drawn as a single capsule from hip to floor is a stick, and four
    sticks under a barrel is a table. The previous rig broke it once, by
    sliding a knee sideways while the foot stayed under the hip - which is a
    splay, not a joint, so there was no magnitude that read as a leg: small
    enough to keep the foot under the body and the joint vanished inside the
    limb; large enough to see and the animal did the splits.

    What separates the two legs is their *shape*, not the sign of one offset.
    A foreleg is close to a column - a slight break back at the elbow, the
    foot landing under the shoulder. A hind leg is a Z: the stifle swings
    forward under the belly, the hock drops back well behind it, and the
    cannon comes forward again to the foot. Every offset below is a multiple
    of the limb's own width, because that is the length a joint has to beat
    to be visible at all.
    """
    # (fraction of the drop, offset as a fraction of the drop, width)
    chain = (((0.00, 0.00, 1.00), (0.34, -0.11, 0.90), (0.74, -0.03, 0.62),
              (1.00, 0.02, 0.54))
             if kind == "fore" else
             ((0.00, 0.00, 1.08), (0.34, 0.20, 0.86), (0.70, -0.13, 0.56),
              (1.00, -0.05, 0.50)))
    drop = foot_y - hip[1]
    pts, ws = [], []
    for t, dx, w in chain:
        pts.append(swing(hip, (hip[0] + dx * abs(drop), hip[1] + drop * t), angle))
        ws.append(up_w * w)
    for i in range(len(pts) - 1):
        s.capsule(pts[i][0], pts[i][1], pts[i + 1][0], pts[i + 1][1],
                  ws[i], ws[i + 1], m)
        # A sphere at the joint. Two capsules meeting at an angle leave a notch
        # on the outside of the bend, and a notch reads as a broken leg. Note
        # the units: `capsule` takes the *width* across a limb, `sphere` takes
        # radii - passing one to the other is what turned these legs into
        # balloons.
        if i:
            s.sphere(pts[i][0], pts[i][1], ws[i] * 0.5, ws[i] * 0.5, m)
    foot = pts[-1]
    s.sphere(foot[0] + 1.2 * k, foot[1] - 0.6 * k, lo_w * 0.52, lo_w * 0.34, paw)
    return foot


# A rat, a boar, a wolf, a toad, a serpent, a yeti and a horse were all drawn
# as the same dog: the painter's only per-creature knobs were colour, scale and
# which tail to hang off the back. Proportion is what names an animal - how far
# the body is off the ground, how long the snout is, what the ears do - so the
# bestiary names a build and the painter reads the numbers off it.
#                  len   leg   snout  ear      neck
#: length, leg, snout, ear, neck, head.
#:
#: `head` was the knob this table was missing, and it is the one that was
#: making a wolf read as a cat. Everything else about the two animals is a
#: matter of degree - both are four-legged, pointy-eared and long-tailed - but
#: a cat carries a small head on a long neck and a wolf carries a big blunt
#: one low and forward. Drawn at a cat's proportions with a tail that curled
#: up, the first enemy in the game was a tabby.
BEAST_BUILDS: dict[str, tuple[float, float, float, str, float, float]] = {
    "canine":     (1.00, 1.00, 1.00, "point", 1.00, 1.00),
    "wolf":       (0.94, 1.02, 1.16, "point", 0.80, 1.20),
    "rodent":     (0.92, 0.70, 1.34, "round", 0.78, 0.86),
    "boar":       (1.08, 0.64, 0.78, "small", 0.70, 1.14),
    "jackal":     (0.96, 1.14, 1.14, "tall",  1.06, 0.94),
    "saurian":    (1.18, 0.72, 1.12, "small", 0.86, 1.06),
    "squat":      (1.02, 0.50, 0.66, "none",  0.58, 1.10),
    "serpent":    (1.36, 0.44, 1.06, "none",  1.12, 0.90),
    "bear":       (1.04, 0.84, 0.76, "round", 0.78, 1.16),
    "equine":     (1.10, 1.26, 1.26, "tall",  1.32, 0.92),
}


def paint_beast(spec: Spec, pose: Pose = REST) -> Canvas:
    f = Forge()
    k = spec.scale
    fur = mat(spec.skin)
    length, leg, snout, ear, neck, head = BEAST_BUILDS.get(
        spec.build, BEAST_BUILDS["canine"])
    body_y = BASE_Y - 26 * k * leg
    foot_y = BASE_Y - 2

    if spec.tail:
        c, s = f.part()
        px, py = MID_X - 17 * k * length, body_y - 3
        # A tail that marches straight back is a pipe. Weight pulls it down
        # along its length, and how fast it falls is most of what separates a
        # rat's whip from a wolf's brush.
        # `arc` is signed: a whip flicks up, a brush hangs. Drawn with the
        # same positive arc as a whip, a wolf's tail curled over its back,
        # which is a cat.
        fall = {"whip": 3.4, "bushy": 5.2, "spade": 2.8}.get(spec.tail, 2.2)
        arc = {"whip": 1.6, "bushy": -1.1, "spade": 1.0}.get(spec.tail, 2.4)
        for i in range(7):
            t = i / 6
            nx = px - 4.2 * k
            ny = (py + fall * k * t * 1.1
                  - math.sin(t * 2.4 + pose.sway * 1.1) * arc * k)
            w = ((11 * k * (1 - t * t * 0.62)) if spec.tail == "bushy"
                 else 6 * k * (1 - t * 0.55))
            s.capsule(px, py, nx, ny, w, w * 0.85, fur.recolour(shift(fur.base, -0.14)))
            px, py = nx, ny
        if spec.tail == "spade":
            s.slab([(px - 7 * k, py), (px, py - 6 * k), (px + 2 * k, py), (px, py + 6 * k)],
                   fur, normal=(-0.3, 0, 0.95))
        f.add(c)

    # far legs
    # Quadruped gait: the diagonal pairs swing together, which is what makes a
    # four-legged walk read as a trot rather than a shuffle. The stride is a
    # fraction of a biped's - four legs at a biped's angle read as scissors.
    QUAD = 0.42
    c, s = f.part()
    dark = fur.recolour(shift(fur.base, -0.26))
    darker = fur.recolour(shift(fur.base, -0.38))
    # The far pair sits in the body's own shadow, which is what puts it behind
    # rather than beside.
    for off, angle, bend in ((-11, pose.front_leg * QUAD, "hind"),
                             (7, pose.back_leg * QUAD, "fore")):
        _quad_leg(s, (MID_X + off * k, body_y + 1 * k), foot_y - 2, bend,
                  k, 6.0 * k, 4.2 * k, dark, angle, darker)
    f.add(c)

    # body
    # Three masses, not one barrel: a deep chest at the shoulder, a ribcage
    # that tapers back to a narrow waist, and a haunch that is the widest
    # thing on the animal. A single ellipse the length of the body is a
    # sausage, and no amount of shading rescues it.
    c, s = f.part()
    s.sphere(MID_X - 12 * k * length, body_y - 1 * k, 13.5 * k * length, 12 * k, fur)
    s.sphere(MID_X - 1 * k * length, body_y + 1 * k, 15 * k * length, 10 * k, fur)
    s.sphere(MID_X + 9 * k * length, body_y - 1 * k, 12 * k, 11.5 * k, fur)
    # The belly catches no light, and that line is what separates the near
    # legs from the body they hang off.
    s.capsule(MID_X - 12 * k, body_y + 9 * k, MID_X + 9 * k, body_y + 8 * k,
              7 * k, 3.4 * k, fur.recolour(shift(fur.base, -0.30)))
    # Shoulder blade, where the foreleg meets the chest.
    s.sphere(MID_X + 8 * k, body_y + 2 * k, 6 * k, 7 * k, fur.recolour(shift(fur.base, 0.07)))
    if spec.tex:
        texture(c, spec.tex, fur, seed=seed_of(spec.key) & 255, density=0.8)
    f.add(c)

    if spec.spikes:
        c, s = f.part()
        _spine_row(c, s, MID_X - 14 * k, body_y - 11 * k, MID_X + 10 * k, body_y - 9 * k,
                   spec.spikes, 9 * k, mat("bone"))
        f.add(c)

    # near legs
    c, s = f.part()
    for off, angle, bend in ((-9, pose.back_leg * QUAD, "hind"),
                             (10, pose.front_leg * QUAD, "fore")):
        _quad_leg(s, (MID_X + off * k, body_y + 1 * k), foot_y, bend,
                  k, 7.0 * k, 4.9 * k, fur, angle, dark)
    f.add(c)

    # neck + head
    c, s = f.part()
    hx = MID_X + (13 + 6 * neck) * k * length + pose.head * 0.8
    hy = body_y - 9 * k * neck + pose.head
    # A neck tapers: thick where it leaves the shoulders, narrow at the skull.
    s.capsule(MID_X + 10 * k * length, body_y - 2 * k, hx - 3 * k, hy + 3 * k,
              14 * k, 9 * k, fur)
    s.sphere(hx - 1 * k, hy, 10 * k * head, 9 * k * head, fur)         # skull
    s.sphere(hx - 2 * k, hy - 4 * k * head, 8.5 * k * head, 5 * k * head,
             fur.recolour(shift(fur.base, 0.09)))                              # brow
    # The snout is the single mark that names the animal: long and fine on a
    # rodent, blunt on a boar, gone on a toad.
    mz = snout
    # A muzzle drawn a hair lighter than the skull is the same mass: the step
    # has to be big enough to survive the downsample or the animal has a face
    # like a thumb.
    s.capsule(hx + 4 * k, hy + 2 * k, hx + (4 + 5 * mz) * k, hy + 3 * k,
              6 * k, 4.4 * k * (1.1 - 0.3 * mz),
              fur.recolour(shift(fur.base, 0.18)))                             # muzzle
    s.sphere(hx + (5 + 5 * mz) * k, hy + 3 * k, 2.6 * k, 2.2 * k,
             fur.recolour(shift(fur.base, -0.42)))                             # nose
    s.capsule(hx + 4 * k, hy + 5.6 * k, hx + (3 + 5 * mz) * k, hy + 6 * k,
              4 * k, 2.6 * k, fur.recolour(shift(fur.base, -0.22)))            # jaw
    eh = hy - 7 * k * head
    if ear == "round":
        for off in (-5, 2):
            s.sphere(hx + off * k, eh, 5.2 * k * head, 5.0 * k * head, fur)
    elif ear == "tall":
        for off in (-4, 2):
            s.cone(hx + off * k, eh, 5 * k * head, 13 * k * head, fur)
    elif ear == "small":
        for off in (-4, 2):
            s.cone(hx + off * k, hy - 5 * k, 4.6 * k, 5 * k, fur)
    elif ear == "point":
        for off in (-4, 2):
            s.cone(hx + off * k, eh + 1 * k, 6 * k * head, 9 * k * head, fur)
    f.add(c)

    if spec.horns:
        c, s = f.part()
        _horn_pair(c, s, hx, hy - 6 * k, 5 * k, 12 * k, mat("bone"), sweep=0.7)
        f.add(c)

    c, _ = f.part()
    _eyes(c, hx + 1.5 * k, hy - 1, 3 * k, hex_to_rgba(spec.eye), spec.eyes)
    f.add(c, seam=False)

    # Fangs, as shapes. Drawn as a column of single `set` calls they were one
    # logical pixel wide - which is one pixel on a phone, so every animal in
    # the game bared two scratches.
    c, s = f.part()
    ivory = ramp("#efe6d2")
    # A mouth line first - a fang with no mouth behind it is a tusk, which is
    # how five of these came out looking like walruses.
    jaw_x = hx + (3 + 5 * snout) * k
    c.line(hx + 3 * k, hy + 5.4 * k, jaw_x, hy + 6.0 * k,
           mix(fur.base, hex_to_rgba("#140d16"), 0.62), weight=1.4)
    for off in (3.6, 6.2):
        s.cone(hx + off * k * (0.6 + 0.4 * snout), hy + 5.8 * k,
               1.9 * k, 2.8 * k, ivory, direction=1.0)
    f.add(c)

    return f.finish(glow=mat(spec.aura).base if spec.aura else None, shadow=k * 1.1, pose=pose)


def paint_arachnid(spec: Spec, pose: Pose = REST) -> Canvas:
    f = Forge()
    k = spec.scale
    shell = mat(spec.skin)
    cy = BASE_Y - 22 * k

    c, s = f.part()
    dark = shell.recolour(shift(shell.base, -0.24))
    for side in (-1, 1):
        for leg in range(4):
            spread = (10 + leg * 5) * k
            # Alternating legs lift in opposite phase, so the crawl cycles.
            lift = pose.sway * (3.0 if (leg + (side > 0)) % 2 == 0 else -3.0) * k
            knee_x = MID_X + side * spread
            knee_y = cy - (13 - leg * 4) * k - lift
            foot_x = MID_X + side * (spread + 9 * k)
            s.capsule(MID_X + side * 5 * k, cy - 2, knee_x, knee_y, 5.5 * k, 4 * k, dark)
            s.capsule(knee_x, knee_y, foot_x, BASE_Y - 1 - max(0.0, lift), 4 * k, 1.8 * k, dark)
    f.add(c)

    c, s = f.part()
    s.sphere(MID_X - 9 * k, cy - 3 * k, 14 * k, 12 * k, shell)     # abdomen
    texture(c, "scale", shell, seed=seed_of(spec.key) & 255, density=0.6)
    f.add(c)

    c, s = f.part()
    s.sphere(MID_X + 8 * k, cy, 9 * k, 8 * k, shell)               # cephalothorax
    f.add(c)

    c, _ = f.part()
    marking = hex_to_rgba(spec.eye, 200)
    for i in range(3):
        c.set(int(MID_X - 9 * k), int(cy - 9 * k + i * 3 * k), marking)
        c.set(int(MID_X - 9 * k) + 1, int(cy - 9 * k + i * 3 * k), marking)
    _eyes(c, MID_X + 10 * k, cy - 2 * k, 3.2 * k, hex_to_rgba(spec.eye), max(4, spec.eyes))
    f.add(c, seam=False)

    c, s = f.part()
    for off in (-2, 3):
        s.capsule(MID_X + 14 * k, cy + 3 * k, MID_X + 17 * k + off, cy + 8 * k, 3.4 * k, 1.4 * k,
                  mat("bone"))
    f.add(c)

    return f.finish(glow=mat(spec.aura).base if spec.aura else None, shadow=k * 1.2, pose=pose)


def paint_blob(spec: Spec, pose: Pose = REST) -> Canvas:
    f = Forge()
    k = spec.scale
    goo = mat(spec.skin)
    cy = BASE_Y - 14 * k

    c, s = f.part()
    # A blob has no limbs, so its whole performance is squash and stretch.
    wob = 1.0 + pose.sway * 0.10 + (pose.squash - 1.0) * 2
    s.sphere(MID_X, cy + (1 - wob) * 6 * k, 22 * k * (2 - wob), 16 * k * wob, goo, squash=0.75)
    # settle the base into a puddle
    for i in range(5):
        x = MID_X - 18 * k + i * 9 * k
        s.sphere(x, BASE_Y - 3, 6 * k, 3.4 * k, goo, squash=0.5)
    for y in range(BASE_Y - 1, SIZE):
        for x in range(SIZE):
            c.erase(x, y)
    f.add(c)

    # a bright specular cap and an inner nucleus sell the translucency
    c, _ = f.part()
    hl = mix(goo.spec, (255, 255, 255, 255), 0.55)
    for dx in range(-4, 5):
        for dy in range(-3, 3):
            if dx * dx / 16 + dy * dy / 8 <= 1:
                c.set(int(MID_X - 9 * k + dx), int(cy - 8 * k + dy), hl)
    f.add(c, seam=False)

    c, s = f.part()
    s.sphere(MID_X + 4 * k, cy + 4 * k, 6 * k, 5 * k, goo.recolour(shift(goo.base, -0.3)))
    f.add(c, seam=False)

    c, _ = f.part()
    _eyes(c, MID_X, cy, 6 * k, hex_to_rgba(spec.eye), spec.eyes)
    for dx in range(-3, 4):
        c.set(int(MID_X + dx), int(cy + 9 * k), shift(goo.base, -0.55))
    f.add(c, seam=False)

    return f.finish(glow=mat(spec.aura).base if spec.aura else None, shadow=k * 1.1, pose=pose)


def paint_flyer(spec: Spec, pose: Pose = REST) -> Canvas:
    f = Forge()
    k = spec.scale
    skin = mat(spec.skin)
    cy = BASE_Y - 44 * k

    c, s = f.part()
    wm = mat("chitin") if (spec.wings or "bat") == "bat" else mat(spec.skin)
    # Wings drive everything a flyer does; the body just follows them.
    _wing_pair(c, s, MID_X, cy - pose.flap * 7 * k, 30 * k * (1 - abs(pose.flap) * 0.22),
               spec.wings or "bat", wm, mat(spec.accent))
    f.add(c, seam=False)

    c, s = f.part()
    s.sphere(MID_X, cy + 2 * k, 9.5 * k, 11 * k, skin)
    s.sphere(MID_X + 1, cy + 11 * k, 6.5 * k, 6 * k, skin)
    if spec.tex:
        texture(c, spec.tex, skin, seed=seed_of(spec.key) & 255, density=0.7)
    f.add(c)

    c, s = f.part()
    for off in (-4, 4):
        s.cone(MID_X + off * k, cy - 8 * k, 5 * k, 8 * k, skin)      # ears
    f.add(c)

    if spec.horns:
        c, s = f.part()
        _horn_pair(c, s, MID_X, cy - 8 * k, 4 * k, 9 * k, mat("bone"))
        f.add(c)

    c, _ = f.part()
    _eyes(c, MID_X, cy, 4 * k, hex_to_rgba(spec.eye), spec.eyes)
    f.add(c, seam=False)

    c, s = f.part()
    for off in (-5, 4):
        s.capsule(MID_X + off * k, cy + 15 * k, MID_X + off * k, cy + 22 * k, 4 * k, 1.6 * k,
                  mat("bone"))
    f.add(c)

    return f.finish(glow=mat(spec.aura).base if spec.aura else None, shadow=0.55 * k, pose=pose)


def paint_undead(spec: Spec, pose: Pose = REST) -> Canvas:
    f = Forge()
    k = spec.scale
    bone = mat("bone")
    cloth = mat(spec.cloth) if spec.cloth != "none" else None
    shoulder_y, waist_y, hip_y = 44, 60, 64
    foot_y = BASE_Y - 3
    head_cy = shoulder_y - 13 * k

    # Out from under the ribs, and with an elbow. Both arms here were single
    # capsules tucked inside the body - the same two faults the humanoid had,
    # left in place because this archetype paints its own limbs.
    back = bone.recolour(shift(bone.base, -0.22))
    back_shoulder = (MID_X - 9 * k, shoulder_y + 2)
    back_hand = swing(back_shoulder, (MID_X - 14 * k, waist_y), pose.back_arm)
    back_elbow = swing(back_shoulder, (MID_X - 13 * k, (shoulder_y + waist_y) * 0.5),
                       pose.back_arm)
    c, s = f.part()
    s.capsule(back_shoulder[0], back_shoulder[1], back_elbow[0], back_elbow[1],
              6 * k, 5 * k, back)
    s.sphere(back_elbow[0], back_elbow[1], 2.8 * k, 2.8 * k, back)
    s.capsule(back_elbow[0], back_elbow[1], back_hand[0], back_hand[1], 5 * k, 4 * k, back)
    f.add(c)

    c, s = f.part()
    for off, angle in ((-6, pose.back_leg), (5, pose.front_leg)):
        hip = (MID_X + off * k * 0.6, hip_y)
        foot = swing(hip, (MID_X + off * k, foot_y - 2), angle)
        s.capsule(hip[0], hip[1], foot[0], foot[1], 7 * k, 5 * k, bone)
    f.add(c)

    if cloth:
        # Shoulders, a waist and a flare - the same garment the living wear.
        # One trapezoid from crown to floor is a tent, and the lich spent a
        # build looking like one.
        c, s = f.part()
        waist = shoulder_y + (foot_y - shoulder_y) * 0.42
        s.capsule(MID_X - 13 * k, shoulder_y + 4, MID_X + 13 * k, shoulder_y + 4,
                  15 * k, 13 * k, cloth)
        s.slab([(MID_X - 12 * k, shoulder_y + 5), (MID_X + 12 * k, shoulder_y + 5),
                (MID_X + 9 * k, waist), (MID_X - 9 * k, waist)],
               cloth, normal=(-0.3, -0.25, 0.92))
        s.slab([(MID_X - 9 * k, waist), (MID_X + 9 * k, waist),
                (MID_X + 17 * k, foot_y + 2), (MID_X - 17 * k, foot_y + 2)],
               cloth, normal=(-0.2, -0.15, 0.97))
        _cloth_folds(c, int(MID_X - 15 * k), int(waist - 2), int(30 * k),
                     int(foot_y - waist + 2), cloth, 5)
        s.capsule(MID_X - 9 * k, waist - 1, MID_X + 9 * k, waist - 1,
                  6 * k, 5 * k, cloth.recolour(shift(cloth.base, -0.26)))
        f.add(c)

    # ribcage: a spine with paired ribs, not a solid barrel
    c, s = f.part()
    s.capsule(MID_X, shoulder_y - 2, MID_X, waist_y, 8 * k, 6 * k, bone)
    # A ribcage is read in the holes, and the holes have to be *cut*. These
    # were painted: a darker bone capsule tucked under each rib as the shadow
    # it casts into the hollow below. Rib plus shadow stood taller than the
    # pitch, so they tiled into an unbroken wall and the silhouette stayed a
    # solid barrel with pale bars across it - which is bandaging, not bone.
    # The ribs are now thinner than the pitch and the space between them is
    # the sprite's own transparency, so the backdrop shows through - or the
    # robe, for the ones that wear one, because the cloth is laid down first.
    for i in range(4):
        yy = shoulder_y + 2 + i * 4.6 * k
        w = (11 - i * 0.9) * k
        for side in (-1, 1):
            s.capsule(MID_X, yy, MID_X + side * w, yy + 2.4 * k,
                      2.3 * k, 1.5 * k, bone)
    s.capsule(MID_X - 10 * k, shoulder_y - 2, MID_X + 10 * k, shoulder_y - 2, 5 * k, 5 * k, bone)
    f.add(c)

    front_shoulder = (MID_X + 6 * k, shoulder_y + 1)
    hand = swing(front_shoulder, (MID_X + 18 * k, waist_y - 9 * k), pose.front_arm)
    elbow = swing(front_shoulder, (MID_X + 13 * k, waist_y - 11 * k), pose.front_arm)
    c, s = f.part()
    s.capsule(front_shoulder[0], front_shoulder[1], elbow[0], elbow[1], 6.5 * k, 5 * k, bone)
    s.sphere(elbow[0], elbow[1], 3 * k, 3 * k, bone)
    s.capsule(elbow[0], elbow[1], hand[0], hand[1], 5.4 * k, 4.2 * k, bone)
    f.add(c)

    # skull
    head_cy = head_cy + pose.head
    c, s = f.part()
    s.capsule(MID_X, head_cy + 9 * k, MID_X, head_cy + 12 * k, 5 * k, 5 * k, bone)
    s.sphere(MID_X + 1, head_cy, 9.5 * k, 9 * k, bone)
    s.slab([(MID_X - 3 * k, head_cy + 5 * k), (MID_X + 8 * k, head_cy + 5 * k),
            (MID_X + 7 * k, head_cy + 10 * k), (MID_X - 2 * k, head_cy + 10 * k)],
           bone, normal=(0.1, 0.3, 0.95))
    f.add(c)

    c, _ = f.part()
    socket = hex_to_rgba("#0d0918")
    for ex in (MID_X - 2, MID_X + 5):
        for dx in range(-2, 3):
            for dy in range(-2, 3):
                if dx * dx + dy * dy <= 5:
                    c.set(int(ex + dx), int(head_cy + dy), socket)
    _eyes(c, MID_X + 1.5, head_cy, 3.5 * k, hex_to_rgba(spec.eye), 2)
    for i in range(4):
        c.set(int(MID_X - 1 + i * 2), int(head_cy + 8 * k), socket)
    f.add(c, seam=False)

    if spec.hood:
        c, s = f.part()
        cm = cloth or mat("shadow")
        _cowl(c, s, cm, head_cy, k, 9)
        f.add(c)
        c, _ = f.part()
        # The only feature in the dark, so they have to carry the face: bright,
        # and with a halo so they read as lit rather than painted on.
        # Inside the opening, not across the face. The eyes are drawn on
        # their own part and composited over the cowl, so nothing clips them:
        # at the spread this used they were half again as wide as the hole
        # they were meant to be looking out of, and the figure read as a
        # snout. Saturated rather than washed toward white - the glow is what
        # carries an eye in the dark, and a pale one has nothing left to glow.
        _eyes(c, MID_X + 2.2, head_cy + 0.6, 2.2 * k,
              mix(hex_to_rgba(spec.eye), (255, 255, 255, 255), 0.2), spec.eyes)
        c.glow(hex_to_rgba(spec.eye), radius=2, strength=0.5)
        f.add(c, seam=False)

    if spec.crown:
        c, s = f.part()
        gold = mat("gold")
        s.capsule(MID_X - 9 * k, head_cy - 8 * k, MID_X + 11 * k, head_cy - 8 * k, 5, 5, gold)
        for i in range(5):
            s.cone(MID_X - 8 * k + i * 5 * k, head_cy - 9 * k, 4.5, 8, gold)
        f.add(c)

    if spec.weapon:
        c, s = f.part()
        paint_weapon(c, s, spec.weapon, hand[0], hand[1], "iron", spec.accent, k * 0.9)
        if abs(pose.front_arm) > 1e-4:
            c = transform(c, tilt=pose.front_arm, pivot=hand)
        f.add(c)

    return f.finish(glow=mat(spec.aura).base if spec.aura else None, shadow=k, pose=pose)


def paint_elemental(spec: Spec, pose: Pose = REST) -> Canvas:
    f = Forge()
    k = spec.scale
    core = mat(spec.skin)
    cy = BASE_Y - 40 * k

    c, s = f.part()
    for i in range(7):
        # The shard ring rotates and breathes; the core pulses against it.
        a = math.tau * i / 7 + 0.35 + pose.spin * math.tau / 7
        r = (24 + pose.pulse * 2.5) * k
        x = MID_X + math.cos(a) * r
        y = cy + math.sin(a) * r * 0.8
        size = (5.5 + 2.6 * math.sin(i * 2.1)) * k
        s.slab([(x, y - size), (x + size * 0.72, y), (x, y + size), (x - size * 0.72, y)],
               core, normal=(math.cos(a) * 0.5, math.sin(a) * 0.5, 0.7), edge_light=False)
    f.add(c, seam=False)

    c, s = f.part()
    s.slab([(MID_X, cy - 20 * k), (MID_X + 11 * k, cy - 5 * k), (MID_X + 8 * k, cy + 14 * k),
            (MID_X - 8 * k, cy + 14 * k), (MID_X - 11 * k, cy - 5 * k)],
           core, normal=(-0.3, -0.35, 0.89))
    texture(c, "energy", core, seed=seed_of(spec.key) & 255, density=0.9)
    f.add(c)

    c, s = f.part()
    s.sphere(MID_X, cy, (8 + pose.pulse * 1.2) * k, (9 + pose.pulse * 1.2) * k,
             core.recolour(mix(core.spec, (255, 255, 255, 255), 0.5)),
             bias=0.3 + pose.pulse * 0.12)
    f.add(c, seam=False)

    c, _ = f.part()
    _eyes(c, MID_X, cy, 4 * k, hex_to_rgba(spec.eye), spec.eyes)
    f.add(c, seam=False)

    return f.finish(glow=hex_to_rgba(spec.eye), shadow=0, pose=pose)


def paint_construct(spec: Spec, pose: Pose = REST) -> Canvas:
    f = Forge()
    k = spec.scale
    metal = mat(spec.metal)
    accent = mat(spec.accent)
    cy = BASE_Y - 44 * k

    c, s = f.part()
    dark = metal.recolour(shift(metal.base, -0.2))
    # A construct has no joints to speak of; its arms and legs slide on rails,
    # which is exactly the read a golem should have.
    # Segmented, with a visible joint between each piece. A golem's limbs do
    # not bend like an arm, but a single tube from shoulder to fist is a
    # chair leg - what says "machine" is the seam between two parts.
    joint = metal.recolour(shift(metal.base, -0.34))
    for side, arm in ((-1, pose.back_arm), (1, pose.front_arm)):
        lift = arm * 9 * k
        sx, sy = MID_X + side * 17 * k, cy - 4 * k - lift
        ex, ey = MID_X + side * 19 * k, cy + 6 * k - lift
        s.capsule(sx, sy, ex, ey, 11 * k, 9.5 * k, dark)
        s.sphere(ex, ey, 5 * k, 5 * k, joint)
        s.capsule(ex, ey, MID_X + side * 20 * k, cy + 15 * k - lift, 9 * k, 8 * k, dark)
        s.sphere(MID_X + side * 20 * k, cy + 17 * k - lift, 6 * k, 6 * k, joint)
    for off, angle in ((-9, pose.back_leg), (8, pose.front_leg)):
        step = angle * 5 * k
        hx = MID_X + off * k
        kx, ky = hx + step * 0.5, BASE_Y - 13 * k
        s.capsule(hx, BASE_Y - 22 * k, kx, ky, 13 * k, 11 * k, dark)
        s.sphere(kx, ky, 5.5 * k, 5.5 * k, joint)
        s.capsule(kx, ky, hx + step, BASE_Y - 5, 11 * k, 9 * k, dark)
        s.slab([(hx + step - 8 * k, BASE_Y - 5), (hx + step + 8 * k, BASE_Y - 5),
                (hx + step + 8 * k, BASE_Y - 1), (hx + step - 8 * k, BASE_Y - 1)],
               joint, normal=(0, -0.3, 0.95))
    f.add(c)

    c, s = f.part()
    # A built thing still has a shape. The torso was one flat quad with a
    # bevel on top, which is a box however well it is lit - and a box with a
    # box head on it is a cardboard robot. It is a chest now: wide and deep
    # across the shoulders, drawn in at the waist, with a raised breastplate
    # catching the key and the shoulder blocks the arms actually hang from.
    s.sphere(MID_X, cy - 4 * k, 16 * k, 13 * k, metal)                    # chest mass
    s.slab([(MID_X - 15 * k, cy - 10 * k), (MID_X + 15 * k, cy - 10 * k),
            (MID_X + 11 * k, cy + 18 * k), (MID_X - 11 * k, cy + 18 * k)],
           metal, normal=(-0.3, -0.25, 0.92))
    s.sphere(MID_X, cy + 15 * k, 12 * k, 8 * k, metal)                    # hips
    # The plate, proud of the chest and lit from a different angle.
    s.slab([(MID_X - 9 * k, cy - 11 * k), (MID_X + 9 * k, cy - 11 * k),
            (MID_X + 7 * k, cy + 7 * k), (MID_X - 7 * k, cy + 7 * k)],
           metal.recolour(shift(metal.base, 0.09)), normal=(-0.18, -0.5, 0.85))
    for side in (-1, 1):
        s.sphere(MID_X + side * 15 * k, cy - 7 * k, 8 * k, 7 * k,
                 metal.recolour(shift(metal.base, 0.05)))                           # shoulders
    texture(c, "stone" if spec.metal == "stone" else "metal", metal,
            seed=seed_of(spec.key) & 255, density=0.7)
    f.add(c)

    c, s = f.part()
    for i in range(3):
        s.capsule(MID_X - 8 * k, cy - 4 * k + i * 8 * k, MID_X + 8 * k, cy - 4 * k + i * 8 * k,
                  4.5 * k, 4.5 * k, accent, bias=0.22 + pose.pulse * 0.14)
    f.add(c, seam=False)

    c, s = f.part()
    s.slab([(MID_X - 8 * k, cy - 32 * k), (MID_X + 8 * k, cy - 32 * k),
            (MID_X + 7 * k, cy - 19 * k), (MID_X - 7 * k, cy - 19 * k)],
           metal, normal=(-0.2, -0.4, 0.89))
    f.add(c)

    c, _ = f.part()
    _eyes(c, MID_X, cy - 26 * k, 4.5 * k, hex_to_rgba(spec.eye), spec.eyes)
    f.add(c, seam=False)

    return f.finish(glow=hex_to_rgba(spec.eye) if spec.aura else None, shadow=k * 1.15, pose=pose)


def paint_aberration(spec: Spec, pose: Pose = REST) -> Canvas:
    f = Forge()
    k = spec.scale
    flesh = mat(spec.skin)
    cy = BASE_Y - 34 * k

    # Seven of these shared one silhouette: the same round head on the same
    # seven arms, differing only in colour and in how many eyes were painted
    # on. Both numbers come off the creature's own key now, so the roster of
    # a zone is a roster rather than a palette swap.
    rs = seed_of(spec.key)
    arms = 6 + rs % 4
    squash = 0.82 + ((rs >> 3) % 7) * 0.06

    c, s = f.part()
    dark = flesh.recolour(shift(flesh.base, -0.18))
    for i in range(arms):
        t = i / max(1, arms - 1)
        # Each tentacle lags the one before it, so the wave travels.
        a = math.pi * (0.12 + 0.76 * t) + pose.sway * 0.18 * math.sin(t * 3.1)
        x, y = MID_X, cy + 10 * k
        for seg in range(6):
            st = seg / 5
            nx = x + math.cos(a) * 5 * k
            ny = y + abs(math.sin(a)) * 4.5 * k + math.sin(st * 4 + i + pose.sway * 2) * 1.6
            if ny > BASE_Y - 1:
                ny = BASE_Y - 1
            s.capsule(x, y, nx, ny, 7 * k * (1 - st * 0.72), 6.4 * k * (1 - st * 0.78), dark)
            x, y = nx, ny
    f.add(c)

    c, s = f.part()
    s.sphere(MID_X, cy, 19 * k, 17 * k * squash, flesh)
    texture(c, "scale", flesh, seed=seed_of(spec.key) & 255, density=0.5)
    f.add(c)

    c, s = f.part()
    maw = hex_to_rgba("#170a1c")
    # A cavity, not a sticker. Flat black *set* over the body is a hole cut in
    # the sprite; darkening what is there leaves the head's own form turning
    # at the lips, and it eases toward the lower one so the mouth has a floor.
    for yy in range(int(cy + 3 * k), int(cy + 13 * k)):
        for xx in range(int(MID_X - 10 * k), int(MID_X + 10 * k)):
            dx = (xx - MID_X) / (9 * k)
            dy = (yy - cy - 8 * k) / (4.5 * k)
            if dx * dx + dy * dy <= 1:
                c.blend(xx, yy, maw, 0.96 - 0.26 * max(0.0, dy))
    # Teeth, as tapered shapes of uneven length sitting on the lip. Drawn as
    # columns of single `set` calls they were one logical pixel wide, so the
    # downsample smeared fourteen of them into an even grey comb - the most
    # prominent feature on the creature read as a barcode.
    ivory = ramp("#efe6d8")
    for i in range(7):
        x = MID_X - 6.6 * k + i * 2.2 * k
        dx = (x - MID_X) / (9 * k)
        half = 4.5 * k * math.sqrt(max(0.0, 1.0 - dx * dx))
        h = (1.7 + 1.1 * ((i * 7) % 3)) * k
        s.cone(x, cy + 8 * k - half, 2.0 * k, min(h, half * 0.85), ivory, direction=1.0)
        s.cone(x + 1.0 * k, cy + 8 * k + half, 1.8 * k, min(h * 0.85, half * 0.7), ivory)
    f.add(c, seam=False)

    c, _ = f.part()
    _eyes(c, MID_X, cy - 5 * k, 6 * k, hex_to_rgba(spec.eye), spec.eyes)
    f.add(c, seam=False)

    return f.finish(glow=hex_to_rgba(spec.eye) if spec.aura else None, shadow=k * 1.2, pose=pose)


def paint_dragon(spec: Spec, pose: Pose = REST) -> Canvas:
    f = Forge()
    k = spec.scale
    hide = mat(spec.skin)
    body_y = BASE_Y - 34 * k

    c, s = f.part()
    _wing_pair(c, s, MID_X - 4 * k, body_y - 10 * k - pose.flap * 6 * k,
               34 * k * (1 - abs(pose.flap) * 0.16), "bat", mat("chitin"))
    f.add(c, seam=False)

    c, s = f.part()
    dark = hide.recolour(shift(hide.base, -0.2))
    px, py = MID_X - 19 * k, body_y + 3 * k
    for i in range(7):
        t = i / 6
        nx = px - 5 * k
        ny = py - math.sin(t * 2.2) * 4.5 * k
        s.capsule(px, py, nx, ny, 10 * k * (1 - t * 0.6), 9 * k * (1 - t * 0.65), dark)
        px, py = nx, ny
    s.slab([(px - 8 * k, py), (px, py - 7 * k), (px + 2 * k, py), (px, py + 7 * k)],
           hide, normal=(-0.35, 0, 0.94))
    f.add(c)

    c, s = f.part()
    QUAD = 0.40
    # Jointed, like the four-legged animals: a drake standing on four straight
    # tubes is a toy horse, whatever is painted on it.
    for off, angle, bend in ((-11, pose.front_leg * QUAD, "hind"),
                             (8, pose.back_leg * QUAD, "fore")):
        _quad_leg(s, (MID_X + off * k, body_y + 6 * k), BASE_Y - 3, bend,
                  k, 7.7 * k, 5.3 * k, dark, angle, dark.recolour(shift(dark.base, -0.14)))
    f.add(c)

    c, s = f.part()
    s.sphere(MID_X - 3 * k, body_y + 2 * k, 21 * k, 14 * k, hide)
    texture(c, "scale", hide, seed=seed_of(spec.key) & 255, density=0.75)
    f.add(c)

    c, s = f.part()
    for off, angle, bend in ((-9, pose.back_leg * QUAD, "hind"),
                             (11, pose.front_leg * QUAD, "fore")):
        foot = _quad_leg(s, (MID_X + off * k, body_y + 6 * k), BASE_Y - 2, bend,
                         k, 8.4 * k, 6.0 * k, hide, angle, hide.recolour(shift(hide.base, -0.2)))
        for cl in range(3):
            s.capsule(foot[0], foot[1] - 2, foot[0] + 2 + cl * 3, foot[1] + 1,
                      3.2 * k, 1.4 * k, mat("bone"))
    f.add(c)

    c, s = f.part()
    hx, hy = MID_X + 20 * k + pose.head * 1.2, body_y - 18 * k + pose.head * 1.6
    s.capsule(MID_X + 9 * k, body_y - 4 * k, hx - 3 * k, hy + 4 * k, 17 * k, 12 * k, hide)
    s.sphere(hx, hy, 11 * k, 9 * k, hide)
    s.slab([(hx + 2 * k, hy - 4 * k), (hx + 15 * k, hy - 1 * k),
            (hx + 15 * k, hy + 4 * k), (hx + 2 * k, hy + 6 * k)],
           hide, normal=(0.2, -0.35, 0.91))
    f.add(c)

    c, s = f.part()
    _spine_row(c, s, MID_X - 16 * k, body_y - 12 * k, MID_X + 8 * k, body_y - 16 * k,
               6, 10 * k, mat("bone"))
    _horn_pair(c, s, hx - 1 * k, hy - 6 * k, 5 * k, 15 * k, mat("bone"), sweep=0.35)
    f.add(c)

    c, _ = f.part()
    _eyes(c, hx + 4 * k, hy - 1 * k, 4 * k, hex_to_rgba(spec.eye), spec.eyes)
    for off in (6, 10):
        for yy in range(int(hy + 4 * k), int(hy + 7 * k)):
            c.set(int(hx + off * k), yy, hex_to_rgba("#f2ecdc"))
    f.add(c, seam=False)

    return f.finish(glow=mat(spec.aura).base if spec.aura else None, shadow=k * 1.35, pose=pose)


ARCHETYPES: dict[str, Callable[[Spec, Pose], Canvas]] = {
    "humanoid": paint_humanoid,
    "beast": paint_beast,
    "arachnid": paint_arachnid,
    "blob": paint_blob,
    "flyer": paint_flyer,
    "undead": paint_undead,
    "elemental": paint_elemental,
    "construct": paint_construct,
    "aberration": paint_aberration,
    "dragon": paint_dragon,
}


def render(spec: Spec, pose: Pose = REST) -> Canvas:
    return ARCHETYPES[spec.archetype](spec, pose)


def render_strip(spec: Spec) -> Canvas:
    """Every clip laid out left to right in one horizontal spritesheet.

    One file per creature rather than 22 keeps the asset count - and the
    single-file bundle's data-URI table - manageable.
    """
    strip = Canvas(SIZE * FRAME_COUNT, SIZE, ART_SCALE)
    index = 0
    for clip in CLIPS:
        for frame in range(clip.frames):
            # `blit` composites device pixels, so the frame offset is device too.
            strip.blit(render(spec, pose_for(clip.name, frame, clip.frames)),
                       index * SIZE * ART_SCALE, 0)
            index += 1
    return strip
