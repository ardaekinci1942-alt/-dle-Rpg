"""Tiny pixel-art drawing toolkit built on Pillow.

Everything in the game's art pipeline is drawn through this module so that the
whole atlas shares one set of conventions: integer pixel coordinates, a hard
1px outline, and a three-stop light ramp (shadow / base / highlight) with the
light source fixed at the upper-left.
"""
from __future__ import annotations

import math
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


@dataclass(frozen=True)
class Ramp:
    """A material: five stops from deep shadow to specular highlight."""

    base: RGBA

    @property
    def deep(self) -> RGBA:
        return shift(saturate(self.base, 0.15), -0.45)

    @property
    def shadow(self) -> RGBA:
        return shift(saturate(self.base, 0.08), -0.24)

    @property
    def mid(self) -> RGBA:
        return self.base

    @property
    def light(self) -> RGBA:
        return shift(self.base, 0.20)

    @property
    def spec(self) -> RGBA:
        return shift(self.base, 0.44)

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
    """A fixed-size RGBA pixel buffer with chunky drawing primitives."""

    def __init__(self, width: int, height: int) -> None:
        self.w = width
        self.h = height
        self.img = Image.new("RGBA", (width, height), TRANSPARENT)
        self.px = self.img.load()

    # -- raw access --------------------------------------------------------
    def set(self, x: int, y: int, color: RGBA) -> None:
        x, y = int(x), int(y)
        if 0 <= x < self.w and 0 <= y < self.h and color[3]:
            if color[3] == 255:
                self.px[x, y] = color
            else:
                self.px[x, y] = _over(color, self.px[x, y])

    def get(self, x: int, y: int) -> RGBA:
        if 0 <= x < self.w and 0 <= y < self.h:
            return self.px[x, y]
        return TRANSPARENT

    def filled(self, x: int, y: int) -> bool:
        return self.get(int(x), int(y))[3] > 0

    # -- primitives --------------------------------------------------------
    def rect(self, x: int, y: int, w: int, h: int, color: RGBA) -> None:
        for yy in range(int(y), int(y + h)):
            for xx in range(int(x), int(x + w)):
                self.set(xx, yy, color)

    def hline(self, x: int, y: int, w: int, color: RGBA) -> None:
        self.rect(x, y, w, 1, color)

    def vline(self, x: int, y: int, h: int, color: RGBA) -> None:
        self.rect(x, y, 1, h, color)

    def line(self, x0: float, y0: float, x1: float, y1: float, color: RGBA, weight: int = 1) -> None:
        steps = max(abs(x1 - x0), abs(y1 - y0))
        steps = max(1, int(math.ceil(steps)))
        for i in range(steps + 1):
            t = i / steps
            x = round(x0 + (x1 - x0) * t)
            y = round(y0 + (y1 - y0) * t)
            if weight <= 1:
                self.set(x, y, color)
            else:
                r = weight // 2
                self.rect(x - r, y - r, weight, weight, color)

    def ellipse(self, cx: float, cy: float, rx: float, ry: float, color: RGBA) -> None:
        if rx <= 0 or ry <= 0:
            return
        for yy in range(int(math.floor(cy - ry)), int(math.ceil(cy + ry)) + 1):
            for xx in range(int(math.floor(cx - rx)), int(math.ceil(cx + rx)) + 1):
                dx = (xx - cx) / rx
                dy = (yy - cy) / ry
                if dx * dx + dy * dy <= 1.0:
                    self.set(xx, yy, color)

    def ring(self, cx: float, cy: float, rx: float, ry: float, color: RGBA, thickness: float = 1.0) -> None:
        for yy in range(int(math.floor(cy - ry)), int(math.ceil(cy + ry)) + 1):
            for xx in range(int(math.floor(cx - rx)), int(math.ceil(cx + rx)) + 1):
                dx = (xx - cx) / rx
                dy = (yy - cy) / ry
                d = dx * dx + dy * dy
                inner = max(0.0, 1.0 - thickness / max(rx, ry)) ** 2
                if inner <= d <= 1.0:
                    self.set(xx, yy, color)

    def poly(self, points: Sequence[tuple[float, float]], color: RGBA) -> None:
        """Scanline fill of an arbitrary polygon."""
        if len(points) < 3:
            return
        ys = [p[1] for p in points]
        for y in range(int(math.floor(min(ys))), int(math.ceil(max(ys))) + 1):
            xs: list[float] = []
            for i in range(len(points)):
                x0, y0 = points[i]
                x1, y1 = points[(i + 1) % len(points)]
                if y0 == y1:
                    continue
                lo, hi = (y0, y1) if y0 < y1 else (y1, y0)
                if lo <= y + 0.5 < hi:
                    t = (y + 0.5 - y0) / (y1 - y0)
                    xs.append(x0 + (x1 - x0) * t)
            xs.sort()
            for i in range(0, len(xs) - 1, 2):
                for x in range(int(math.floor(xs[i] + 0.5)), int(math.floor(xs[i + 1] + 0.5)) + 1):
                    self.set(x, y, color)

    # -- shading -----------------------------------------------------------
    def shade_column(self, x: int, y: int, h: int, mat: Ramp, t0: float, t1: float) -> None:
        """Vertical gradient strip through a material ramp."""
        for i in range(int(h)):
            t = t0 + (t1 - t0) * (i / max(1, h - 1))
            self.set(x, int(y) + i, mat.at(t))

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
                    self.get(x + dx, y + dy)[3] == 0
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

    def outline(self, color: RGBA, diagonal: bool = False) -> None:
        """Wrap the silhouette in a 1px border drawn *outside* the shape."""
        offsets = [(1, 0), (-1, 0), (0, 1), (0, -1)]
        if diagonal:
            offsets += [(1, 1), (1, -1), (-1, 1), (-1, -1)]
        targets: set[tuple[int, int]] = set()
        for y in range(self.h):
            for x in range(self.w):
                if self.px[x, y][3] > 0:
                    continue
                if any(self.get(x + dx, y + dy)[3] > 0 for dx, dy in offsets):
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
                if self.get(x + 1, y)[3] == 0 or self.get(x, y + 1)[3] == 0:
                    self.px[x, y] = mix(cur, color, amount)

    def rim_light(self, color: RGBA, amount: float = 0.5) -> None:
        """Brighten the upper-left silhouette edge."""
        for y in range(self.h):
            for x in range(self.w):
                cur = self.px[x, y]
                if cur[3] == 0:
                    continue
                if self.get(x - 1, y)[3] == 0 or self.get(x, y - 1)[3] == 0:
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
        mask = self.img.split()[3].filter(ImageFilter.GaussianBlur(radius))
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
        img.save(path)

    def trim_to(self, width: int, height: int) -> "Canvas":
        out = Canvas(width, height)
        out.blit(self, (width - self.w) // 2, (height - self.h) // 2)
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
