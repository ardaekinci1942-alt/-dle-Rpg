"""Tiny pixel-art drawing toolkit built on Pillow.

Everything in the game's art pipeline is drawn through this module so that the
whole atlas shares one set of conventions: integer pixel coordinates, a hard
1px outline, and a three-stop light ramp (shadow / base / highlight) with the
light source fixed at the upper-left.
"""
from __future__ import annotations

import math
import random
from dataclasses import dataclass
from typing import Iterable, Sequence

from PIL import Image, ImageDraw, ImageFilter

RGBA = tuple[int, int, int, int]

TRANSPARENT: RGBA = (0, 0, 0, 0)


# --------------------------------------------------------------------------
# colour helpers
# --------------------------------------------------------------------------
def hex_to_rgba(value: str, alpha: int = 255) -> RGBA:
    value = value.lstrip("#")
    if len(value) == 3:
        value = "".join(ch * 2 for ch in value)
    r, g, b = (int(value[i : i + 2], 16) for i in (0, 2, 4))
    return (r, g, b, alpha)


def mix(a: RGBA, b: RGBA, t: float) -> RGBA:
    t = max(0.0, min(1.0, t))
    return tuple(round(a[i] + (b[i] - a[i]) * t) for i in range(4))  # type: ignore[return-value]


def shift(color: RGBA, amount: float) -> RGBA:
    """Lighten (amount > 0) or darken (amount < 0) while keeping alpha."""
    if amount >= 0:
        return mix(color, (255, 255, 255, color[3]), amount)
    return mix(color, (16, 14, 24, color[3]), -amount)


def saturate(color: RGBA, amount: float) -> RGBA:
    r, g, b, a = color
    grey = 0.299 * r + 0.587 * g + 0.114 * b
    return (
        max(0, min(255, round(grey + (r - grey) * (1 + amount)))),
        max(0, min(255, round(grey + (g - grey) * (1 + amount)))),
        max(0, min(255, round(grey + (b - grey) * (1 + amount)))),
        a,
    )


#: Shadows take the colour of the sky they are lit by, highlights the colour
#: of the key. Shifting only the brightness of a material - the same hue made
#: darker and lighter - is the thing that makes rendered art look like a
#: coloured-in drawing: real surfaces change temperature across a form, and
#: the eye reads that as light long before it reads the value.
SHADOW_TINT = (74, 104, 168, 255)
LIGHT_TINT = (255, 236, 194, 255)


@dataclass(frozen=True)
class Ramp:
    """A material: five stops from deep shadow to specular highlight."""

    base: RGBA

    @property
    def deep(self) -> RGBA:
        return mix(shift(saturate(self.base, 0.18), -0.62), SHADOW_TINT, 0.22)

    @property
    def shadow(self) -> RGBA:
        return mix(shift(saturate(self.base, 0.10), -0.34), SHADOW_TINT, 0.13)

    @property
    def mid(self) -> RGBA:
        return self.base

    @property
    def light(self) -> RGBA:
        return mix(shift(self.base, 0.21), LIGHT_TINT, 0.10)

    @property
    def spec(self) -> RGBA:
        return mix(shift(self.base, 0.46), LIGHT_TINT, 0.26)

    @property
    def line(self) -> RGBA:
        return shift(saturate(self.base, 0.2), -0.62)

    def at(self, t: float) -> RGBA:
        """Sample the ramp; 0 = deep shadow, 1 = specular."""
        stops = [self.deep, self.shadow, self.mid, self.light, self.spec]
        t = max(0.0, min(0.999, t)) * (len(stops) - 1)
        i = int(t)
        return mix(stops[i], stops[i + 1], t - i)


def ramp(value: str) -> Ramp:
    return Ramp(hex_to_rgba(value))


# --------------------------------------------------------------------------
# canvas
# --------------------------------------------------------------------------
class Canvas:
    """An RGBA buffer that painters address in logical units.

    A painter draws a character in a 96-unit space and does not care how many
    real pixels that becomes. `scale` is how many device pixels one logical
    unit is worth: at 1 the drawing is exactly the pixel art it always was, at
    2 every curve and every ink line is resolved twice as finely, which is the
    difference between a line that reads as drawn and one that reads as a
    staircase.

    Two coordinate spaces, kept straight by naming: methods taking a shape
    (`ellipse`, `poly`, `set`…) are in logical units, while whole-buffer passes
    (`outline`, `glow`, `stamp`…) walk `self.w`/`self.h`, which are device.
    """

    def __init__(self, width: int, height: int, scale: int = 1) -> None:
        self.s = max(1, int(scale))
        self.lw = width
        self.lh = height
        self.w = width * self.s
        self.h = height * self.s
        self.img = Image.new("RGBA", (self.w, self.h), TRANSPARENT)
        self.px = self.img.load()

    # -- raw access --------------------------------------------------------
    def setdev(self, x: int, y: int, color: RGBA) -> None:
        """Writes exactly one device pixel. The inner loop of every shape."""
        if 0 <= x < self.w and 0 <= y < self.h and color[3]:
            if color[3] == 255:
                self.px[x, y] = color
            else:
                self.px[x, y] = _over(color, self.px[x, y])

    def set(self, x: int, y: int, color: RGBA) -> None:
        """Paints one *logical* pixel: a scale x scale block of device ones."""
        if self.s == 1:
            self.setdev(int(x), int(y), color)
            return
        bx, by = int(x) * self.s, int(y) * self.s
        for dy in range(self.s):
            for dx in range(self.s):
                self.setdev(bx + dx, by + dy, color)

    def get(self, x: int, y: int) -> RGBA:
        """Samples a logical pixel, at the origin of its block."""
        return self.getdev(int(x) * self.s, int(y) * self.s)

    def getdev(self, x: int, y: int) -> RGBA:
        if 0 <= x < self.w and 0 <= y < self.h:
            return self.px[x, y]
        return TRANSPARENT

    def filled(self, x: int, y: int) -> bool:
        return self.get(int(x), int(y))[3] > 0

    def blend(self, x: int, y: int, color: RGBA, amount: float) -> None:
        """Mixes a colour into a logical pixel that is already painted.

        Painters that shade what they just drew - fold lines, eye sockets, a
        cut-out - used to reach into the buffer directly. That works only when
        one logical pixel is one device pixel; at any other scale it writes a
        stray mark in the corner of the frame. This is the supported way.
        """
        cur = self.get(x, y)
        if cur[3]:
            self.set(x, y, mix(cur, color, amount))

    def erase(self, x: int, y: int) -> None:
        """Clears a logical pixel outright, for cut-outs and masks."""
        if self.s == 1:
            self.px[int(x), int(y)] = TRANSPARENT
            return
        bx, by = int(x) * self.s, int(y) * self.s
        for dy in range(self.s):
            for dx in range(self.s):
                if 0 <= bx + dx < self.w and 0 <= by + dy < self.h:
                    self.px[bx + dx, by + dy] = TRANSPARENT

    # -- primitives --------------------------------------------------------
    def rect(self, x: float, y: float, w: float, h: float, color: RGBA) -> None:
        s = self.s
        for yy in range(round(y * s), round((y + h) * s)):
            for xx in range(round(x * s), round((x + w) * s)):
                self.setdev(xx, yy, color)

    def hline(self, x: int, y: int, w: int, color: RGBA) -> None:
        self.rect(x, y, w, 1, color)

    def vline(self, x: int, y: int, h: int, color: RGBA) -> None:
        self.rect(x, y, 1, h, color)

    def line(self, x0: float, y0: float, x1: float, y1: float, color: RGBA, weight: float = 1) -> None:
        s = self.s
        steps = max(1, int(math.ceil(max(abs(x1 - x0), abs(y1 - y0)) * s)))
        r = weight * s / 2
        for i in range(steps + 1):
            t = i / steps
            x = (x0 + (x1 - x0) * t) * s
            y = (y0 + (y1 - y0) * t) * s
            if weight <= 1 and s == 1:
                self.setdev(round(x), round(y), color)
            else:
                for dy in range(int(math.floor(y - r)), int(math.ceil(y + r)) + 1):
                    for dx in range(int(math.floor(x - r)), int(math.ceil(x + r)) + 1):
                        self.setdev(dx, dy, color)

    def ellipse(self, cx: float, cy: float, rx: float, ry: float, color: RGBA) -> None:
        if rx <= 0 or ry <= 0:
            return
        s = self.s
        for yy in range(int(math.floor((cy - ry) * s)), int(math.ceil((cy + ry) * s)) + 1):
            for xx in range(int(math.floor((cx - rx) * s)), int(math.ceil((cx + rx) * s)) + 1):
                dx = ((xx + 0.5) / s - cx) / rx
                dy = ((yy + 0.5) / s - cy) / ry
                if dx * dx + dy * dy <= 1.0:
                    self.setdev(xx, yy, color)

    def ring(self, cx: float, cy: float, rx: float, ry: float, color: RGBA, thickness: float = 1.0) -> None:
        s = self.s
        inner = max(0.0, 1.0 - thickness / max(rx, ry)) ** 2
        for yy in range(int(math.floor((cy - ry) * s)), int(math.ceil((cy + ry) * s)) + 1):
            for xx in range(int(math.floor((cx - rx) * s)), int(math.ceil((cx + rx) * s)) + 1):
                dx = ((xx + 0.5) / s - cx) / rx
                dy = ((yy + 0.5) / s - cy) / ry
                d = dx * dx + dy * dy
                if inner <= d <= 1.0:
                    self.setdev(xx, yy, color)

    def poly(self, points: Sequence[tuple[float, float]], color: RGBA) -> None:
        """Scanline fill of an arbitrary polygon."""
        if len(points) < 3:
            return
        s = self.s
        ys = [p[1] for p in points]
        for dev_y in range(int(math.floor(min(ys) * s)), int(math.ceil(max(ys) * s)) + 1):
            y = (dev_y + 0.5) / s
            xs: list[float] = []
            for i in range(len(points)):
                x0, y0 = points[i]
                x1, y1 = points[(i + 1) % len(points)]
                if y0 == y1:
                    continue
                lo, hi = (y0, y1) if y0 < y1 else (y1, y0)
                if lo <= y < hi:
                    t = (y - y0) / (y1 - y0)
                    xs.append(x0 + (x1 - x0) * t)
            xs.sort()
            for i in range(0, len(xs) - 1, 2):
                for dev_x in range(round(xs[i] * s), round(xs[i + 1] * s) + 1):
                    self.setdev(dev_x, dev_y, color)

    # -- shading -----------------------------------------------------------
    def shade_column(self, x: float, y: float, h: float, mat: Ramp, t0: float, t1: float) -> None:
        """Vertical gradient strip through a material ramp."""
        s = self.s
        rows = max(1, round(h * s))
        for i in range(rows):
            t = t0 + (t1 - t0) * (i / max(1, rows - 1))
            for dx in range(s):
                self.setdev(round(x * s) + dx, round(y * s) + i, mat.at(t))

    def shade_body(self, mat: Ramp, light=(-0.55, -0.75), strength: float = 1.0) -> None:
        """Re-light every opaque pixel using a cheap directional normal.

        The normal is estimated from how far a pixel sits from the silhouette
        edge, which reads as a soft volumetric round-off on chunky sprites.
        """
        dist = self._distance_field()
        if not dist:
            return
        maxd = max(dist.values())
        lx, ly = light
        norm = math.hypot(lx, ly) or 1.0
        lx, ly = lx / norm, ly / norm
        for (x, y), d in dist.items():
            if self.px[x, y][3] == 0:
                continue
            gx = self._edge_gradient(dist, x, y, 1, 0)
            gy = self._edge_gradient(dist, x, y, 0, 1)
            g = math.hypot(gx, gy)
            if g > 0:
                gx, gy = gx / g, gy / g
            # Outward surface normal is the *negative* distance gradient, so the
            # dot product against the light vector picks up a sign flip.
            lam = -(gx * lx + gy * ly)
            depth = min(1.0, d / max(1.0, maxd * 0.62))
            t = 0.5 + (lam * 0.30 + (depth - 0.45) * 0.22) * strength
            self.set(x, y, mat.at(t))

    def _distance_field(self) -> dict[tuple[int, int], float]:
        field: dict[tuple[int, int], float] = {}
        frontier: list[tuple[int, int]] = []
        for y in range(self.h):
            for x in range(self.w):
                if self.px[x, y][3] == 0:
                    continue
                edge = any(
                    self.getdev(x + dx, y + dy)[3] == 0
                    for dx, dy in ((1, 0), (-1, 0), (0, 1), (0, -1))
                )
                if edge:
                    field[(x, y)] = 1.0
                    frontier.append((x, y))
        head = 0
        while head < len(frontier):
            x, y = frontier[head]
            head += 1
            d = field[(x, y)]
            for dx, dy in ((1, 0), (-1, 0), (0, 1), (0, -1)):
                nx, ny = x + dx, y + dy
                if not (0 <= nx < self.w and 0 <= ny < self.h):
                    continue
                if self.px[nx, ny][3] == 0 or (nx, ny) in field:
                    continue
                field[(nx, ny)] = d + 1.0
                frontier.append((nx, ny))
        return field

    @staticmethod
    def _edge_gradient(field: dict[tuple[int, int], float], x: int, y: int, dx: int, dy: int) -> float:
        a = field.get((x - dx, y - dy), 0.0)
        b = field.get((x + dx, y + dy), 0.0)
        return b - a

    def outline(self, color: RGBA, diagonal: bool = False, weight: int = 1) -> None:
        """Wrap the silhouette in a border drawn *outside* the shape.

        Applied one ring at a time: the ring a pass draws is opaque, so the
        next pass sees it as part of the shape and wraps around that. Growing
        the offsets instead would round the corners off a thick line.
        """
        offsets = [(1, 0), (-1, 0), (0, 1), (0, -1)]
        if diagonal:
            offsets += [(1, 1), (1, -1), (-1, 1), (-1, -1)]
        for _ in range(max(1, weight)):
            targets: set[tuple[int, int]] = set()
            for y in range(self.h):
                for x in range(self.w):
                    if self.px[x, y][3] > 0:
                        continue
                    if any(self.getdev(x + dx, y + dy)[3] > 0 for dx, dy in offsets):
                        targets.add((x, y))
            for x, y in targets:
                self.px[x, y] = color

    def inner_shadow(self, color: RGBA, amount: float = 0.35) -> None:
        """Darken pixels that sit against the lower-right silhouette edge."""
        for y in range(self.h):
            for x in range(self.w):
                cur = self.px[x, y]
                if cur[3] == 0:
                    continue
                if self.getdev(x + 1, y)[3] == 0 or self.getdev(x, y + 1)[3] == 0:
                    self.px[x, y] = mix(cur, color, amount)

    def rim_light(self, color: RGBA, amount: float = 0.5) -> None:
        """Brighten the upper-left silhouette edge."""
        for y in range(self.h):
            for x in range(self.w):
                cur = self.px[x, y]
                if cur[3] == 0:
                    continue
                if self.getdev(x - 1, y)[3] == 0 or self.getdev(x, y - 1)[3] == 0:
                    self.px[x, y] = mix(cur, color, amount)

    # -- composition -------------------------------------------------------
    def blit(self, other: "Canvas", ox: int = 0, oy: int = 0) -> None:
        self.img.alpha_composite(other.img, (int(ox), int(oy)))
        self.px = self.img.load()

    def mirror_x(self, axis: int | None = None) -> None:
        """Mirror the left half onto the right half for symmetric bodies."""
        mid = self.w // 2 if axis is None else axis
        for y in range(self.h):
            for x in range(mid):
                src = self.px[x, y]
                tx = 2 * mid - 1 - x
                if 0 <= tx < self.w and src[3]:
                    self.px[tx, y] = src

    def glow(self, color: RGBA, radius: int = 3, strength: float = 0.55) -> None:
        """Additive bloom behind the sprite, used for elemental enemies."""
        mask = self.img.split()[3].filter(ImageFilter.GaussianBlur(radius * self.s))
        layer = Image.new("RGBA", self.img.size, color[:3] + (0,))
        layer.putalpha(mask.point(lambda v: int(v * strength)))
        merged = Image.alpha_composite(layer, self.img)
        self.img = merged
        self.px = self.img.load()

    def shadow_blob(self, cx: float, cy: float, rx: float, ry: float, alpha: int = 90) -> None:
        self.ellipse(cx, cy, rx, ry, (10, 8, 18, alpha))

    # -- output ------------------------------------------------------------
    def scaled(self, factor: int) -> Image.Image:
        return self.img.resize((self.w * factor, self.h * factor), Image.NEAREST)

    def save(self, path: str, scale: int = 1) -> None:
        img = self.scaled(scale) if scale > 1 else self.img
        if SUPERSAMPLE > 1:
            # Box-filtered down to the shipped size: this is where the
            # hard-edged pixels a painter sets turn into a smooth edge.
            img = img.resize((max(1, img.width // SUPERSAMPLE),
                              max(1, img.height // SUPERSAMPLE)), Image.LANCZOS)
        # Palettised, because anti-aliasing is expensive in a way flat colour
        # was not: smoothing every edge turns a handful of tones into tens of
        # thousands, and the wolf went from 67KB to 239KB. Quantising it back
        # to 255 costs a mean error under one level per channel - invisible -
        # and lands at 41KB, which is smaller than the hard-edged sprite it
        # replaces. The whole bundle gets sharper art *and* gets lighter.
        img.quantize(colors=255, method=Image.FASTOCTREE,
                     dither=Image.Dither.NONE).save(path, optimize=True)

    def trim_to(self, width: int, height: int) -> "Canvas":
        """Re-frames into a different logical size, keeping the device scale."""
        out = Canvas(width, height, self.s)
        out.blit(self, (out.w - self.w) // 2, (out.h - self.h) // 2)
        return out


def _over(src: RGBA, dst: RGBA) -> RGBA:
    sa = src[3] / 255.0
    da = dst[3] / 255.0
    oa = sa + da * (1 - sa)
    if oa <= 0:
        return TRANSPARENT
    return (
        round((src[0] * sa + dst[0] * da * (1 - sa)) / oa),
        round((src[1] * sa + dst[1] * da * (1 - sa)) / oa),
        round((src[2] * sa + dst[2] * da * (1 - sa)) / oa),
        round(oa * 255),
    )


# --------------------------------------------------------------------------
# premium shading
# --------------------------------------------------------------------------
#: 4x4 ordered (Bayer) matrix, normalised to 0..1.
BAYER4 = [
    [0.0625, 0.5625, 0.1875, 0.6875],
    [0.8125, 0.3125, 0.9375, 0.4375],
    [0.2500, 0.7500, 0.1250, 0.6250],
    [1.0000, 0.5000, 0.8750, 0.3750],
]


def bayer(x: int, y: int) -> float:
    return BAYER4[y & 3][x & 3]


def _norm(v) -> tuple[float, float]:
    x, y = v
    n = math.hypot(x, y) or 1.0
    return x / n, y / n


def _surface_normal(field: dict[tuple[int, int], float], x: int, y: int) -> tuple[float, float]:
    gx = field.get((x + 1, y), 0.0) - field.get((x - 1, y), 0.0)
    gy = field.get((x, y + 1), 0.0) - field.get((x, y - 1), 0.0)
    n = math.hypot(gx, gy)
    if n == 0:
        return 0.0, -1.0
    # outward normal is the negative gradient of the distance field
    return -gx / n, -gy / n


def _crowding(c: "Canvas", x: int, y: int) -> float:
    """Fraction of the 5x5 neighbourhood that is solid; high in crevices."""
    filled = 0
    for yy in range(y - 2, y + 3):
        for xx in range(x - 2, x + 3):
            if c.getdev(xx, yy)[3]:
                filled += 1
    return filled / 25.0


# --------------------------------------------------------------------------
# material texture passes
# --------------------------------------------------------------------------
def texture(c: "Canvas", kind: str, mat: Ramp, seed: int = 0, density: float = 1.0) -> None:
    """Stamps a material pattern over every opaque pixel.

    Texture is what separates "a brown shape" from "leather". Each pattern is
    driven by position so it stays stable across regenerations.
    """
    rng = random.Random(seed)
    for y in range(c.h):
        for x in range(c.w):
            if c.px[x, y][3] == 0:
                continue
            cur = c.px[x, y]

            if kind == "scale":
                # offset rows of arcs
                row = y // 3
                ox = x + (row % 2) * 2
                if ox % 4 == 0 and y % 3 == 0:
                    c.px[x, y] = mix(cur, shift(cur, -0.30), 0.8 * density)
                elif ox % 4 == 1 and y % 3 == 1:
                    c.px[x, y] = mix(cur, shift(cur, 0.16), 0.55 * density)

            elif kind == "fur":
                if (x * 7 + y * 3) % 11 == 0:
                    c.px[x, y] = mix(cur, shift(cur, -0.22), 0.7 * density)
                elif (x * 5 + y * 9) % 13 == 0:
                    c.px[x, y] = mix(cur, shift(cur, 0.18), 0.5 * density)

            elif kind == "cloth":
                if y % 4 == 0 and (x + y) % 3 == 0:
                    c.px[x, y] = mix(cur, shift(cur, -0.18), 0.6 * density)

            elif kind == "metal":
                # vertical brushing plus an occasional specular streak
                if x % 5 == 0:
                    c.px[x, y] = mix(cur, shift(cur, 0.20), 0.45 * density)
                elif x % 7 == 3:
                    c.px[x, y] = mix(cur, shift(cur, -0.16), 0.4 * density)

            elif kind == "stone":
                if rng.random() < 0.10 * density:
                    c.px[x, y] = mix(cur, shift(cur, -0.26), 0.7)
                elif rng.random() < 0.06 * density:
                    c.px[x, y] = mix(cur, shift(cur, 0.16), 0.6)

            elif kind == "bone":
                if (x * 3 + y * 5) % 17 == 0:
                    c.px[x, y] = mix(cur, shift(cur, -0.24), 0.55 * density)

            elif kind == "energy":
                if (x * 3 - y * 2 + int(bayer(x, y) * 6)) % 5 == 0:
                    c.px[x, y] = mix(cur, mat.spec, 0.45 * density)


def contact_shadow(c: "Canvas", cx: float, cy: float, rx: float, ry: float) -> None:
    """A soft elliptical shadow with a dithered edge, drawn under a sprite."""
    s = c.s
    for yy in range(int((cy - ry) * s) - 1, int((cy + ry) * s) + 2):
        for xx in range(int((cx - rx) * s) - 1, int((cx + rx) * s) + 2):
            dx = ((xx + 0.5) / s - cx) / max(0.001, rx)
            dy = ((yy + 0.5) / s - cy) / max(0.001, ry)
            d = dx * dx + dy * dy
            if d > 1.0:
                continue
            core = 1.0 - d
            alpha = 150 * core
            if core < 0.45 and bayer(xx, yy) > core / 0.45:
                continue
            c.setdev(xx, yy, (8, 6, 16, int(alpha)))


# --------------------------------------------------------------------------
# analytically shaded primitives
# --------------------------------------------------------------------------
# A distance field cannot tell a sphere from a slab: its gradient collapses
# along the medial axis, which puts a star-shaped seam through the middle of
# every rounded form. Shading each primitive from the normal it actually has
# is both cheaper and what gives pixel art its solidity, so forms are built
# from these rather than filled and re-lit afterwards.

LIGHT = (-0.48, -0.62, 0.62)   # key light: upper-left, slightly toward viewer

#: Fraction of a band step over which two tones are allowed to interleave.
#: Narrow on purpose - the dither is a seam, not a texture.
TRANSITION_LO = 0.34
TRANSITION_HI = 0.66

# --------------------------------------------------------------------------
# house style
# --------------------------------------------------------------------------
# The game is drawn as bold flat cartoon art: three cel tones per material, no
# dithering, and a thick ink line around every silhouette. The numbers live
# here rather than at each call site because the style is a property of the
# game, not of any one painter - a creature, an icon and a tree have to come
# out of the same pen or the screen reads as three games at once.

#: Cel tones per material, or 0 for continuous shading.
#:
#: Zero. Banding is what made every surface read as cut paper: a limb got one
#: flat tone for the lit side and one for the dark, and no amount of extra
#: steps turns a staircase into a curve. The lighting below is a real shading
#: model now - lambert, a Blinn-Phong highlight and a rim - sampled smoothly
#: along the material ramp, which is what makes a shoulder look like a
#: shoulder rather than a shape filled with two colours.
BANDS = 0

#: No interleaving between tones. With continuous shading there is no seam to
#: dither across; it survives only for callers that ask for banding.
DITHER = 0.0

#: Low, so the shadow side actually goes dark. The rim light below is what
#: keeps a dark silhouette from disappearing into a dark backdrop, which is
#: the job the heavy ink line used to do badly.
AMBIENT = 0.09

#: Where the tones sit on the material ramp. Nearly the whole range now: with
#: continuous shading the ends are a deep shadow and a bright highlight, not
#: the two extremes of a three-step staircase that had to be pulled in to stop
#: it reading as black and white.
SPAN = (0.06, 0.97)

#: Blinn-Phong highlight. The tightness is what reads as material: a low
#: exponent spreads the highlight over the whole form and looks like plastic,
#: a high one keeps it to a glint and looks like metal.
SPEC_POWER = 22.0
SPEC_STRENGTH = 0.40
SPEC_COLOR = (255, 250, 236, 255)

#: Light wrapping around the silhouette from behind. This is what separates a
#: character from the backdrop now that the ink line is a hairline, and it is
#: the single thing that most makes a flat sprite look lit rather than filled.
RIM_POWER = 3.4
RIM_STRENGTH = 0.46
RIM_COLOR = (176, 214, 255, 255)

#: Ink line thickness, in *logical* units.
#:
#: One. A two-unit line is a cartoon convention, and it fights shading that is
#: trying to describe a surface: the eye reads the border, not the form. A
#: hairline still separates the character from the backdrop, and the rim light
#: does the rest - which is how it is done when the art is meant to look lit.
INK_WEIGHT = 1

#: How many device pixels one logical unit of character art is worth.
#:
#: The line around a silhouette is the whole style, and at one device pixel per
#: unit that line is a staircase - which is what "the drawings look cheap"
#: means in practice. At two it is resolved finely enough to read as drawn.
#: Only characters and icons pay for it; the scenery is flat colour, where the
#: extra pixels would buy nothing but file size.
ART_SCALE = 4

#: How much of `ART_SCALE` is thrown away again when a file is written.
#:
#: Painters draw into four device pixels per logical unit and the PNG keeps
#: two, which is what anti-aliases every edge in the game. A procedural
#: painter sets whole pixels, so without this every silhouette is a staircase
#: and every curve is a flight of steps - the single thing that most separates
#: art that looks drawn from art that looks plotted. It costs four times the
#: pixels while rendering and nothing at all in the shipped file.
SUPERSAMPLE = 2


def _n3(v):
    x, y, z = v
    n = math.sqrt(x * x + y * y + z * z) or 1.0
    return x / n, y / n, z / n


class Shaded:
    """Draws lit primitives into a canvas."""

    def __init__(self, canvas: "Canvas", bands: int = BANDS, dither: float = DITHER,
                 light=LIGHT, ambient: float = AMBIENT, span=SPAN) -> None:
        self.c = canvas
        # 0 means continuous; anything else is that many cel steps.
        self.bands = bands if bands <= 0 else max(2, bands)
        self.dither = dither
        self.light = _n3(light)
        self.ambient = ambient
        self.span = span
        # Viewer at (0, 0, 1); the Blinn-Phong halfway vector never changes.
        lx, ly, lz = self.light
        self.half = _n3((lx, ly, lz + 1.0))

    # -- shading -----------------------------------------------------------
    def _tone(self, mat: Ramp, lam: float, x: int, y: int, bias: float = 0.0,
              dither: bool = True, n: tuple[float, float, float] | None = None) -> RGBA:
        """The lit colour of one pixel.

        Lambert for the form, a Blinn-Phong highlight for the material, and a
        rim where the surface turns away from the viewer. The last two need
        the surface normal; callers that only have a flat facet pass none and
        get the diffuse term alone, which is right for a plate anyway.
        """
        t = max(0.0, min(1.0, self.ambient + lam * (1.0 - self.ambient) + bias))

        if self.bands > 0:
            band = t * (self.bands - 1)
            low = int(band)
            frac = band - low
            # Dither only inside a narrow seam between two bands. Dithering
            # the whole range turns every surface into static.
            if dither and self.dither > 0 and TRANSITION_LO < frac < TRANSITION_HI:
                if (frac - TRANSITION_LO) / (TRANSITION_HI - TRANSITION_LO) > bayer(x, y):
                    low += 1
            elif frac >= TRANSITION_HI:
                low += 1
            t = min(self.bands - 1, low) / (self.bands - 1)

        lo, hi = self.span
        out = mat.at(lo + (hi - lo) * t)
        if n is None:
            return out

        nx, ny, nz = n
        # Blinn-Phong: the halfway vector between the key light and a viewer
        # looking straight down the z axis.
        hx, hy, hz = self.half
        spec = nx * hx + ny * hy + nz * hz
        if spec > 0.0:
            out = mix(out, SPEC_COLOR, (spec ** SPEC_POWER) * SPEC_STRENGTH)
        # Rim: brightest where the surface is edge-on to the viewer, and only
        # on the side the key light can actually reach around to.
        facing = 1.0 - max(0.0, min(1.0, nz))
        if facing > 0.0:
            # Only where the key can actually reach around the form. Adding a
            # floor here put a cold edge on the shadow side of everything,
            # which reads as fog rather than as light.
            rim = (facing ** RIM_POWER) * max(0.0, lam)
            out = mix(out, RIM_COLOR, rim * RIM_STRENGTH)
        return out

    def _lambert(self, nx: float, ny: float, nz: float) -> float:
        lx, ly, lz = self.light
        return max(0.0, nx * lx + ny * ly + nz * lz)

    # -- primitives --------------------------------------------------------
    def sphere(self, cx: float, cy: float, rx: float, ry: float, mat: Ramp,
               bias: float = 0.0, squash: float = 1.0) -> None:
        """A lit ellipsoid. `squash` flattens the implied depth for discs."""
        s = self.c.s
        for yy in range(int(math.floor((cy - ry) * s)), int(math.ceil((cy + ry) * s)) + 1):
            for xx in range(int(math.floor((cx - rx) * s)), int(math.ceil((cx + rx) * s)) + 1):
                nx = ((xx + 0.5) / s - cx) / rx
                ny = ((yy + 0.5) / s - cy) / ry
                r2 = nx * nx + ny * ny
                if r2 > 1.0:
                    continue
                nz = math.sqrt(max(0.0, 1.0 - r2)) * squash
                self.c.setdev(xx, yy, self._tone(mat, self._lambert(nx, ny, nz), xx, yy, bias,
                                                 n=(nx, ny, nz)))

    def capsule(self, x0: float, y0: float, x1: float, y1: float,
                w0: float, w1: float, mat: Ramp, bias: float = 0.0) -> None:
        """A lit tapered cylinder - the workhorse for limbs, tails and hafts."""
        dx, dy = x1 - x0, y1 - y0
        length = math.hypot(dx, dy)
        if length < 0.001:
            self.sphere(x0, y0, w0 / 2, w0 / 2, mat, bias)
            return
        ux, uy = dx / length, dy / length
        px, py = -uy, ux                      # unit perpendicular in screen space

        # Marched in device pixels: at scale two a limb is twice as long in
        # real pixels and needs twice as many samples, or it comes out striped.
        sc = self.c.s
        steps = int(length * 3 * sc) + 1
        for i in range(steps + 1):
            t = i / steps
            cx = x0 + dx * t
            cy = y0 + dy * t
            r = (w0 + (w1 - w0) * t) / 2
            if r < 0.4 / sc:
                continue
            span = int(math.ceil(r * sc)) + 1
            for k in range(-span, span + 1):
                u = k / (r * sc)              # -1..1 across the cylinder
                if abs(u) > 1.0:
                    continue
                nz = math.sqrt(max(0.0, 1.0 - u * u))
                nx = px * u
                ny = py * u
                xx = int(round(cx * sc + px * k))
                yy = int(round(cy * sc + py * k))
                self.c.setdev(xx, yy, self._tone(mat, self._lambert(nx, ny, nz), xx, yy, bias,
                                                 n=(nx, ny, nz)))

    def slab(self, points, mat: Ramp, normal=(0.0, 0.0, 1.0), bias: float = 0.0,
             edge_light: bool = True) -> None:
        """A flat lit polygon - armour plates, blades, banners, crystal facets."""
        nx, ny, nz = _n3(normal)
        lam = self._lambert(nx, ny, nz)

        mask = Canvas(self.c.lw, self.c.lh, self.c.s)
        mask.poly(points, (255, 255, 255, 255))
        edge = self.c.s                       # the facet border, in device pixels
        for yy in range(self.c.h):
            for xx in range(self.c.w):
                if not mask.px[xx, yy][3]:
                    continue
                b = bias
                if edge_light:
                    # brighten the upper-left border of the facet so adjacent
                    # plates read as separate pieces rather than one mass
                    if not mask.getdev(xx - edge, yy)[3] or not mask.getdev(xx, yy - edge)[3]:
                        b += 0.16
                    elif not mask.getdev(xx + edge, yy)[3] or not mask.getdev(xx, yy + edge)[3]:
                        b -= 0.14
                self.c.setdev(xx, yy, self._tone(mat, lam, xx, yy, b, dither=False))

    def cone(self, cx: float, cy: float, w: float, h: float, mat: Ramp,
             direction: float = -1.0, bias: float = 0.0) -> None:
        """A lit cone - horns, spikes, helm crests. `direction` -1 points up."""
        sc = self.c.s
        steps = int(abs(h) * 3 * sc) + 1
        for i in range(steps + 1):
            t = i / steps
            r = (w / 2) * (1.0 - t)
            if r < 0.4 / sc:
                continue
            y = cy + direction * h * t
            span = int(math.ceil(r * sc)) + 1
            for k in range(-span, span + 1):
                u = k / (r * sc)
                if abs(u) > 1.0:
                    continue
                nz = math.sqrt(max(0.0, 1.0 - u * u))
                xx = int(round(cx * sc + k))
                yy = int(round(y * sc))
                self.c.setdev(xx, yy, self._tone(mat, self._lambert(u, -0.25, nz), xx, yy, bias,
                                                 n=(u, -0.25, nz)))

    def blade(self, x0: float, y0: float, x1: float, y1: float, width: float,
              mat: Ramp, taper: float = 0.35) -> None:
        """A lit blade: two bevelled faces meeting at a bright central fuller."""
        dx, dy = x1 - x0, y1 - y0
        length = math.hypot(dx, dy) or 1.0
        ux, uy = dx / length, dy / length
        px, py = -uy, ux

        sc = self.c.s
        steps = int(length * 3 * sc) + 1
        for i in range(steps + 1):
            t = i / steps
            cx = x0 + dx * t
            cy = y0 + dy * t
            r = (width / 2) * (1.0 - taper * t)
            if r < 0.4 / sc:
                continue
            span = int(math.ceil(r * sc)) + 1
            for k in range(-span, span + 1):
                u = k / (r * sc)
                if abs(u) > 1.0:
                    continue
                # two facets: the sign of u picks which way the bevel faces
                face = 0.72 if u < 0 else -0.72
                nz = math.sqrt(max(0.0, 1.0 - face * face))
                lam = self._lambert(px * face, py * face, nz)
                bias = 0.30 if abs(u) < 0.28 else 0.0     # central fuller
                xx = int(round(cx * sc + px * k))
                yy = int(round(cy * sc + py * k))
                self.c.setdev(xx, yy, self._tone(mat, lam, xx, yy, bias,
                                                 n=(px * face, py * face, nz)))


def stamp(dst: "Canvas", src: "Canvas", edge: RGBA | None = None) -> None:
    """Composites `src` onto `dst`, drawing a dark seam where they overlap.

    Characters are assembled back-to-front from separately lit forms. Without
    a seam an arm crossing a torso in a similar tone melts into it and the
    silhouette turns to mush; a one-pixel darker line where a nearer form
    covers a farther one is what keeps the parts readable.
    """
    if edge is not None:
        border: list[tuple[int, int]] = []
        for y in range(dst.h):
            for x in range(dst.w):
                if src.px[x, y][3]:
                    continue
                if dst.px[x, y][3] == 0:
                    continue
                if any(src.getdev(x + dx, y + dy)[3] for dx, dy in ((1, 0), (-1, 0), (0, 1), (0, -1))):
                    border.append((x, y))
        for x, y in border:
            # Nearly solid: in a flat cartoon style the line where one form
            # covers another is drawn line-art, the same weight as the outline
            # around the outside, not a soft contact shadow.
            dst.px[x, y] = mix(dst.px[x, y], edge, 0.92)

    dst.img.alpha_composite(src.img)
    dst.px = dst.img.load()


def transform(c: "Canvas", tilt: float = 0.0, squash: float = 1.0,
              dx: float = 0.0, dy: float = 0.0, pivot: tuple[float, float] | None = None,
              flash: float = 0.0, alpha: float = 1.0) -> "Canvas":
    """Applies a frame's whole-body transform, pivoting about the feet.

    Kept as a post-pass rather than folded into every draw call: rotation and
    squash apply to the assembled figure, and doing them once on the finished
    pixels is both simpler and avoids each limb rounding to the grid twice.
    """
    img = c.img
    # The pivot and the offsets arrive in logical units; the image is device.
    sc = c.s
    px, py = pivot if pivot else (c.lw / 2, c.lh - 8)
    px, py = px * sc, py * sc
    dx, dy = dx * sc, dy * sc

    if abs(tilt) > 1e-4 or abs(squash - 1.0) > 1e-4:
        cos_t, sin_t = math.cos(tilt), math.sin(tilt)
        # Inverse affine, because PIL maps destination pixels back to source.
        sy = 1.0 / max(0.05, squash)
        a, b = cos_t, sin_t * sy
        d, e = -sin_t, cos_t * sy
        cx = px - (a * px + b * py)
        fy = py - (d * px + e * py)
        img = img.transform(img.size, Image.AFFINE, (a, b, cx, d, e, fy), Image.NEAREST)

    if abs(dx) > 1e-4 or abs(dy) > 1e-4:
        img = img.transform(img.size, Image.AFFINE, (1, 0, -dx, 0, 1, -dy), Image.NEAREST)

    out = Canvas(c.lw, c.lh, sc)
    out.img = img
    out.px = out.img.load()

    if flash > 0.001:
        for y in range(out.h):
            for x in range(out.w):
                cur = out.px[x, y]
                if cur[3]:
                    out.px[x, y] = mix(cur, (255, 236, 236, cur[3]), min(1.0, flash * 0.75))

    if alpha < 0.999:
        band = out.img.split()[3].point(lambda v: int(v * max(0.0, alpha)))
        out.img.putalpha(band)
        out.px = out.img.load()

    return out
