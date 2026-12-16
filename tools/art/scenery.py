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
from pixel import (ART_SCALE, INK_WEIGHT, Canvas, RGBA, Ramp, Shaded, hex_to_rgba,
                   mix, ramp, seed_of, shift)

BAND_W = 320
SKY_W, SKY_H = 320, 180
# The near band is tall on purpose: a tree the height of a character's knee
# reads as a shrub, and a screen full of shrubs reads as an empty field. The
# reference's trees stand taller than its cast, so these do too.
FAR_H, MID_H, GROUND_H = 140, 150, 64
FRAME_W, FRAME_H = 320, 320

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
    """Fills everything under a wave, with an anti-aliased crest.

    Stepped per *logical* column this drew a staircase: one column is four
    device pixels wide at `ART_SCALE`, so every hill in the game had visible
    4px treads along its skyline. Marching device columns makes the tread a
    quarter the size, and blending the boundary pixel by the fractional part
    of the height removes it altogether - a horizon is the longest edge in
    the picture and the one place a stair is impossible to miss.
    """
    s = c.s
    faded = (color[0], color[1], color[2], 0)
    for xd in range(c.w):
        h = (base_y + _wave(xd / s, c.lw, harmonics)) * s
        top = int(math.floor(h))
        frac = h - top
        if 0 <= top < c.h and frac > 0.004:
            cur = c.px[xd, top]
            c.px[xd, top] = mix(color, cur if cur[3] else faded, frac)
        for yd in range(max(0, top + 1), c.h):
            c.px[xd, yd] = color
        if cap is not None:
            for yd in range(max(0, top + 1), min(c.h, top + 1 + 2 * s)):
                c.px[xd, yd] = cap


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
    # Lit as volumes, from the same upper-left key as everything else: a
    # cloud built from a flat body with a flat crown laid over it is two
    # stickers, and it was the one thing left in the sky still drawn that way.
    # `span` keeps the sampling in the upper half of the ramp: a cloud has no
    # deep shadow in it, and the full ramp turns one into a grey boulder.
    # Drawn into a canvas of its own, so the underside can be found from the
    # cloud's own alpha. On the sky canvas every pixel is already opaque, so
    # there is no way to tell cloud from sky there - which is how the last
    # two attempts at an underside both ended up painting a bar.
    x0, y0 = cx - w * 0.9, cy - h * 1.9
    bw, bh = int(w * 1.8) + 4, int(h * 3.2) + 4
    bank = Canvas(bw, bh, c.s)
    s = Shaded(bank, ambient=0.34, span=(0.46, 0.99))
    # A cloud is a soft matte mass: at full gloss every lobe took a tight
    # specular bead, which on white reads as chrome. The rim stays low -
    # past about a third it eats the silhouette it is meant to push back.
    cm = Ramp(mix(body, lit, 0.5)).matte(rim=0.25)
    for lx, ly, lr in lobes:
        s.sphere(lx - x0, ly - y0, lr * 1.25, lr, cm, squash=0.5)

    # The underside darkens the cloud that is there; it does not draw a shape
    # across it. `rect` *writes*, so a "soft" bar of rows is still a bar, and
    # it struck straight through the lit lobes - the same mistake a contact
    # shadow makes when it sets instead of multiplying. Each column is shaded
    # up from its own lowest cloud pixel, which is what makes the bottom of a
    # bank read as one mass turning away from the light rather than as lobes.
    shade = mix(body, hex_to_rgba("#6f7fa8"), 0.42)
    depth = max(2.0, h * 0.75)
    for xx in range(bank.lw):
        low = -1
        for yy in range(bank.lh - 1, -1, -1):
            if bank.get(xx, yy)[3]:
                low = yy
                break
        if low < 0:
            continue
        for yy in range(low, max(-1, int(low - depth)), -1):
            if not bank.get(xx, yy)[3]:
                continue
            t = 1.0 - (low - yy) / depth
            bank.blend(xx, yy, shade, 0.5 * t * t)
    _paste(c, bank, int(x0 * c.s), int(y0 * c.s))


def _paste(dst: Canvas, src: Canvas, ox: int, oy: int) -> None:
    """Composite `src` at a device offset that may hang off any edge.

    `Canvas.blit` hands the offset straight to PIL, which refuses a source
    that does not fit inside the destination - and a cloud bank near the edge
    of the sky never does.
    """
    im = src.img
    cx0, cy0 = max(0, -ox), max(0, -oy)
    cx1 = min(im.width, dst.w - ox)
    cy1 = min(im.height, dst.h - oy)
    if cx1 <= cx0 or cy1 <= cy0:
        return
    if (cx0, cy0, cx1, cy1) != (0, 0, im.width, im.height):
        im = im.crop((cx0, cy0, cx1, cy1))
    dst.img.alpha_composite(im, (ox + cx0, oy + cy0))
    dst.px = dst.img.load()


def make_sky(zone: str) -> Canvas:
    """Gradient, cloud banks and the zone's light source."""
    top, bottom, _, _, glow_hex = ZONE_SKIES[zone]
    c = Canvas(SKY_W, SKY_H, ART_SCALE)
    a, b = hex_to_rgba(top), hex_to_rgba(bottom)
    for y in range(SKY_H):
        t = y / (SKY_H - 1)
        # eased so the bright band near the horizon is wide
        c.rect(0, y, SKY_W, 1, mix(a, b, t ** 0.72))

    rng = random.Random(seed_of(zone) & 0xFFFF)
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
    # Upper-left, because that is where LIGHT puts the key on every sprite.
    # The sun sat on the right for the whole of development while the cast
    # was lit from the left - every shadow in the picture pointed at it.
    cx, cy = int(SKY_W * 0.26), int(SKY_H * 0.24)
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


# --------------------------------------------------------------------------
# props
# --------------------------------------------------------------------------
# Scenery used to be drawn with flat fills and then given an inner shadow and
# a rim as a post-pass. That is a cut-paper look, and it was the last place in
# the game still wearing it: the cast got lambert, a Blinn-Phong highlight and
# a rim sampled along each material's ramp, and then stood in front of a tree
# that was a mint pill on a brown stick. Props are lit by the same `Shaded`
# the characters are, from the same key, so the whole picture agrees about
# where the light is.


def _contact(c: Canvas, cx: float, cy: float, rx: float, ry: float,
             strength: float = 0.55) -> None:
    """Darkens the band where a prop meets the ground.

    Not `shadow_blob`: that *writes* a translucent black, which is right over
    a transparent sprite canvas and punches a hole straight through an opaque
    one. A band is opaque, so the shadow has to multiply what is already
    there - and it falls off, because a hard-edged ellipse under a tree reads
    as a puddle.
    """
    s = c.s
    for yy in range(max(0, int((cy - ry) * s)), min(c.h, int((cy + ry) * s) + 1)):
        for xx in range(max(0, int((cx - rx) * s)), min(c.w, int((cx + rx) * s) + 1)):
            u = ((xx + 0.5) / s - cx) / rx
            v = ((yy + 0.5) / s - cy) / ry
            d = u * u + v * v
            if d >= 1.0:
                continue
            cur = c.px[xx, yy]
            if not cur[3]:
                continue
            c.px[xx, yy] = mix(cur, (18, 22, 44, cur[3]), strength * (1.0 - d) ** 1.4)


def _tree(s: Shaded, x: float, y: float, k: float, bark: Ramp, leaf: Ramp,
          rng: random.Random) -> None:
    """A trunk that tapers and forks, under a crown of lit clumps.

    The crown is the part that matters, and it took two tries. One ellipse of
    flat green is a lollipop whatever you shade it with; ringing it with
    fourteen evenly spaced circles of one size made a bunch of grapes. So the
    masses were given genuinely different sizes and half-buried in each
    other - and it was still a bag of balloons, because the fault was never
    the arrangement. It was the *material*: every clump was drawn as a fully
    shaded sphere, so each one carried its own hot specular, its own rim and
    its own dark-to-light gradient, and fifteen of those read as fifteen
    objects however they are stacked.

    A canopy is one mass with a bumpy surface. So the big form is shaded
    once, in full, and carries the light; the clumps on top of it are matte,
    rimless and `flat`, which leaves them their silhouette and takes away the
    curvature that was making each one a ball. Their value comes from where
    they sit in the crown - sunward clumps lighter, the ones in the canopy's
    own shade darker - and that is what the eye reads as a lit tree.
    """
    h = (38 + rng.uniform(0, 22)) * k
    lean = rng.uniform(-2.4, 2.4) * k
    spread = (15.0 + rng.uniform(0, 4.5)) * k

    # Bark is wood, not a wet pipe: knock the highlight down but leave a rim
    # so the trunk still separates from the foliage behind it.
    bark_m = bark.finish(gloss=0.16, sharp=0.5, rim=0.55)
    # The crown carries the light; the clumps on it do not light themselves.
    crown_m = leaf.matte(rim=0.30)
    clump_m = leaf.matte(rim=0.0)

    # trunk: wide at the root, narrow at the fork, leaning off true
    s.capsule(x, y + 2 * k, x + lean * 0.4, y - h * 0.56, 10.5 * k, 6.6 * k, bark_m)
    s.capsule(x + lean * 0.4, y - h * 0.56, x + lean, y - h * 0.88, 6.6 * k, 4.2 * k, bark_m)
    # two boughs into the crown, so the canopy is carried rather than balanced
    for side, reach in ((-1, 0.95), (1, 0.8)):
        s.capsule(x + lean * 0.7, y - h * (0.64 + 0.08 * reach),
                  x + lean + side * 12 * k * reach, y - h * (0.94 + 0.06 * reach),
                  4.6 * k, 2.0 * k, bark_m)

    cx, cy = x + lean, y - h - 2 * k

    # The one shaded form, kept deliberately *smaller* than the clumps that
    # go on it. Drawn full size it is the largest thing in the crown, so it
    # is the thing that draws the silhouette - a smooth convex disc, with
    # every clump safely inside it and contributing nothing to the outline.
    # Undersized, the clumps hang past its edge and the gaps between them are
    # the notches that say foliage.
    s.sphere(cx + 0.6 * k, cy + 2.4 * k, spread * 0.80, spread * 0.64,
             crown_m, bias=-0.04, squash=0.92)

    def place(ux: float, uy: float, ur: float, flat: float, jitter: bool) -> None:
        # Bias from position, not from a table: the key is upper left, so a
        # clump up and to the left of centre is in the light and one down and
        # to the right is in the crown's own shade. A canopy lit evenly is a
        # ball; a canopy lit per clump is a bag of balloons.
        j = rng.uniform(0.86, 1.14) if jitter else 1.0
        # Leaves do not grow in circles. A clump squashed anywhere from a
        # wide pad to a near-disc is what stops the eye counting them.
        asp = rng.uniform(0.60, 1.02)
        s.sphere(cx + ux * spread, cy + uy * spread,
                 ur * spread * j, ur * spread * asp * j,
                 clump_m, bias=-(ux * 0.17 + uy * 0.26), flat=flat)

    # Big masses, asymmetric on purpose, half-buried in one another.
    for ux, uy, ur in ((-0.52, 0.04, 0.56), (0.50, 0.12, 0.50),
                       (-0.08, -0.44, 0.56), (-0.78, 0.30, 0.38),
                       (0.76, 0.34, 0.34), (0.14, 0.46, 0.44),
                       (-0.38, -0.64, 0.31)):
        place(ux, uy, ur, 0.70, True)

    # Then the frill: smaller clumps half-buried in the rim, at sizes that
    # vary enough that nobody counts them. Flatter still - out here they are
    # pure silhouette, and any gradient on them reads as a separate berry.
    for _ in range(9):
        a = rng.uniform(0, math.tau)
        rr = rng.uniform(0.14, 0.30) * spread
        d = rng.uniform(0.72, 1.00)
        place(math.cos(a) * d, math.sin(a) * 0.74 * d, rr / spread, 0.84, False)


def _mushroom(s: Shaded, x: float, y: float, k: float, stalk: Ramp, cap: Ramp,
              rng: random.Random) -> None:
    """Stalk, cap, gills and spots. The gills are what say "underside"."""
    big = rng.random() < 0.5
    w = (10.5 if big else 7.5) * k
    stem_h = (19 if big else 12) * k
    bend = rng.uniform(-1.6, 1.6) * k
    s.capsule(x, y + 1, x + bend, y - stem_h, 6.4 * k, 5.0 * k, stalk)
    # A ring of gills under the cap, drawn before it so the cap overhangs.
    s.capsule(x + bend - w * 0.56, y - stem_h + 1.5 * k,
              x + bend + w * 0.56, y - stem_h + 1.5 * k,
              4.6 * k, 4.6 * k, stalk.recolour(shift(stalk.base, -0.42)))
    s.sphere(x + bend, y - stem_h + 1 * k, w, w * 0.70, cap, squash=0.80)
    for i in range(3 if big else 2):
        a = -0.9 + i * 0.85
        s.sphere(x + bend + math.cos(a) * w * 0.48, y - stem_h - w * 0.22 + math.sin(a) * 2 * k,
                 2.4 * k, 1.7 * k, cap.recolour(shift(cap.base, 0.34)), bias=0.12)


def _rock(s: Shaded, x: float, y: float, k: float, stone: Ramp, rng: random.Random) -> None:
    """A boulder: a main mass, a shoulder and a chip, all sitting on the line."""
    w = (17 + rng.uniform(0, 5)) * k
    s.sphere(x, y - w * 0.52, w, w * 0.70, stone, squash=0.86)
    s.sphere(x + w * 0.68, y - w * 0.22, w * 0.55, w * 0.42, stone, squash=0.86, bias=-0.08)
    s.sphere(x - w * 0.74, y - w * 0.16, w * 0.40, w * 0.30, stone, squash=0.86, bias=-0.05)
    # A lit facet across the sunward shoulder: rock is faceted, not rolled.
    s.slab([(x - w * 0.80, y - w * 0.62), (x - w * 0.05, y - w * 0.96),
            (x + w * 0.42, y - w * 0.70), (x - w * 0.30, y - w * 0.44)],
           stone, normal=(-0.42, -0.60, 0.68), edge_light=False)


def _crystal(s: Shaded, x: float, y: float, k: float, gem: Ramp, rng: random.Random) -> None:
    """A shard cluster. Facets, because that is the whole of what a crystal is.

    Each face gets its own normal, so the same ramp reads as three different
    brightnesses meeting at a hard edge - which no amount of shading applied
    to one silhouette will do.
    """
    for j, (ox, scale, tilt) in enumerate((( -7.0, 0.62, -0.22), (6.5, 0.70, 0.18), (0.0, 1.0, 0.0))):
        h = (30 + rng.uniform(0, 14)) * k * scale
        w = 9.5 * k * scale
        bx = x + ox * k
        tipx = bx + tilt * h
        s.slab([(tipx, y - h), (bx + w * 0.15, y - h * 0.34), (bx, y)],
               gem, normal=(-0.62, -0.38, 0.68), edge_light=False, bias=0.06)
        s.slab([(tipx, y - h), (bx + w, y - h * 0.40), (bx + w * 0.55, y),
                (bx + w * 0.15, y - h * 0.34)],
               gem, normal=(0.52, -0.22, 0.82), edge_light=False, bias=-0.10)
        # A bright core line down the ridge where the two faces meet.
        s.capsule(tipx, y - h * 0.94, bx + w * 0.14, y - h * 0.30, 1.6 * k, 1.0 * k,
                  gem.recolour(shift(gem.base, 0.42)), bias=0.3)


def _grave(s: Shaded, x: float, y: float, k: float, stone: Ramp, rng: random.Random) -> None:
    """A leaning headstone on a plinth."""
    tilt = rng.uniform(-2.6, 2.6) * k
    h = (24 + rng.uniform(0, 10)) * k
    s.slab([(x - 9 * k + tilt, y - h), (x + 9 * k + tilt, y - h),
            (x + 10 * k, y), (x - 10 * k, y)], stone, normal=(-0.30, -0.26, 0.92))
    s.sphere(x + tilt, y - h + 1 * k, 9 * k, 7 * k, stone, squash=0.7)
    # A sunk face, so the stone has a front rather than being a slab.
    s.slab([(x - 5.5 * k + tilt, y - h + 4 * k), (x + 5.5 * k + tilt, y - h + 4 * k),
            (x + 6 * k, y - 4 * k), (x - 6 * k, y - 4 * k)],
           stone.recolour(shift(stone.base, -0.26)), normal=(-0.1, 0.1, 0.99), edge_light=False)
    s.capsule(x - 12 * k, y - 1 * k, x + 12 * k, y - 1 * k, 5 * k, 5 * k,
              stone.recolour(shift(stone.base, -0.12)))


def _coral(s: Shaded, x: float, y: float, k: float, m: Ramp, rng: random.Random) -> None:
    """A fan of tapering arms with bulbs on the ends."""
    s.sphere(x, y - 2 * k, 9 * k, 5 * k, m, squash=0.8)
    for j in range(4):
        a = -math.pi * (0.28 + 0.16 * j) + rng.uniform(-0.07, 0.07)
        reach = (24 + rng.uniform(0, 10)) * k
        ex, ey = x + math.cos(a) * reach, y - 2 * k + math.sin(a) * reach
        mx, my = x + math.cos(a + 0.22) * reach * 0.55, y - 2 * k + math.sin(a + 0.22) * reach * 0.55
        s.capsule(x, y - 2 * k, mx, my, 5.4 * k, 4.0 * k, m)
        s.capsule(mx, my, ex, ey, 4.0 * k, 2.4 * k, m)
        s.sphere(ex, ey, 3.0 * k, 3.0 * k, m.recolour(shift(m.base, 0.26)), bias=0.14)


def make_mid(zone: str) -> Canvas:
    """The near band: a low ridge with lit props standing on it."""
    _, _, _, near_hex, _ = ZONE_SKIES[zone]
    c = Canvas(BAND_W, MID_H, ART_SCALE)
    m = ramp(near_hex)

    harmonics = [(2, 6, 1.4), (4, 3, 0.3), (9, 1.5, 2.0)]
    # The ground the props stand on sits low in a tall band, leaving the room
    # above it for the props themselves.
    horizon = MID_H - 26
    _ridge(c, horizon, harmonics, m.base)

    rng = random.Random(seed_of(zone, 'props') & 0xFFFF)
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
    s = Shaded(layer)
    # Materials, all derived from the zone's own near colour so every zone
    # keeps its palette, with the trunk pulled toward a neutral bark brown.
    # Finish per surface, not one gloss for the band. Leaves, bark, stone and
    # a mushroom stalk are matte; the only thing out here that should catch
    # the key is a gem, and that is exactly what makes it read as one.
    leaf = m.recolour(shift(m.base, 0.08)).matte(rim=0.55)
    bark = ramp("#6b4426").finish(gloss=0.16, sharp=0.5, rim=0.6)
    stone = Ramp(mix(shift(m.base, -0.18), hex_to_rgba("#8e8d9c"), 0.55)
                 ).finish(gloss=0.08, sharp=0.45, rim=0.7)
    gem = Ramp(mix(m.base, hex_to_rgba("#9fe8ff"), 0.35)
               ).finish(gloss=1.35, sharp=1.3, rim=1.1)
    stalk = Ramp(mix(shift(m.base, 0.30), hex_to_rgba("#e8e2d4"), 0.55)
                 ).matte(rim=0.7)
    # The signature prop takes the zone's own accent, the same colour as the
    # small things scattered on the field below. Drawn in the foliage green
    # it was a second tree: a band whose landmark reads as more of the
    # background has no landmark in it.
    cap = Ramp(mix(hex_to_rgba(GROUND_PROP[zone]), m.base, 0.22)
               ).finish(gloss=0.22, sharp=0.4, rim=0.85)

    # Laid down back to front, so the shorter pieces overlap the taller ones
    # and the band has depth rather than a single row of silhouettes. Few and
    # far apart: the characters fight in front of this band, and a prop at
    # every interval turns into a picket fence they stand behind.
    # Sizes vary per prop, not per rank. Nine props at two sizes read as two
    # rows of identical furniture; the eye counts them. A stand of trees has
    # saplings and old growth in it, and that is most of what makes a band
    # look grown rather than placed.
    plan: list[tuple[float, str, float]] = []
    for i in range(5):
        plan.append((i * (BAND_W / 5) + rng.randint(2, 46), second,
                     0.60 + rng.random() * 0.46))
    for i in range(4):
        plan.append((i * (BAND_W / 4) + rng.randint(10, 70), props,
                     0.72 + rng.random() * 0.50))
    plan.sort(key=lambda p: p[2])            # small ones in front

    for x, kind, size in plan:
        y = horizon + _wave(x, BAND_W, harmonics)
        # Drawn three times, one band apart. The primitives clip, so this
        # costs the two off-screen copies and buys a prop that crosses the
        # seam instead of being sliced in half by it - this band scrolls
        # forever, so a cut edge is visible every few seconds.
        for wrap in (-BAND_W, 0, BAND_W):
            px = x + wrap
            if px < -40 or px > BAND_W + 40:
                continue
            if kind == "tree":
                _tree(s, px, y, size, bark, leaf, random.Random(int(x * 31) ^ 0x51))
            elif kind == "mushroom":
                _mushroom(s, px, y, size, stalk, cap, random.Random(int(x * 17) ^ 0x7b))
            elif kind == "rock":
                _rock(s, px, y, size, stone, random.Random(int(x * 13) ^ 0x3d))
            elif kind == "crystal":
                _crystal(s, px, y, size, gem, random.Random(int(x * 23) ^ 0x1f))
            elif kind == "grave":
                _grave(s, px, y, size, stone, random.Random(int(x * 29) ^ 0x66))
            elif kind == "coral":
                _coral(s, px, y, size, cap, random.Random(int(x * 11) ^ 0x44))

    # A fringe along the crest. The ridge is a filled column per x, so its top
    # is a clean mathematical curve - which reads as a cut edge however well
    # the things standing on it are drawn.
    fringe = Shaded(layer)
    fm = m.recolour(shift(m.base, -0.06)).matte(rim=0.45)
    frng = random.Random(seed_of(zone, 'fringe') & 0xFFFF)
    for i in range(130):
        fx = frng.uniform(0, BAND_W)
        fy = horizon + _wave(fx, BAND_W, harmonics)
        fh = frng.uniform(1.6, 4.2)
        fringe.capsule(fx, fy + 1, fx + frng.uniform(-1.6, 1.6), fy - fh, 1.5, 0.5, fm)

    # A contact shadow where each prop meets the ridge, so nothing floats.
    for x, _kind, size in plan:
        y = horizon + _wave(x, BAND_W, harmonics)
        for wrap in (-BAND_W, 0, BAND_W):
            _contact(c, x + wrap, y + 1, 14 * size, 3.2 * size, 0.42)
    c.blit(layer)
    _haze(c, hex_to_rgba(ZONE_SKIES[zone][1]), 0, horizon, 0.22)
    return c


def make_ground(zone: str) -> Canvas:
    """The field the fight stands on: lit turf with lit things lying on it."""
    _, _, _, near_hex, _ = ZONE_SKIES[zone]
    c = Canvas(BAND_W, GROUND_H, ART_SCALE)
    m = ramp(near_hex)

    # Two flat bands: a strip of lighter ground at the horizon and the field
    # below it, with a lip of shadow where they meet instead of an ink rule.
    lip = int(GROUND_H * 0.22)
    # The lip used to be a flat lighter rectangle. Behind the near band's
    # props that bright strip read as a river running across the zone; it is
    # a gradient now, so the field recedes into the horizon instead.
    for y in range(lip):
        c.rect(0, y, BAND_W, 1, mix(m.at(0.60), m.at(0.58), (y / max(1, lip)) ** 0.7))
    c.rect(0, lip, BAND_W, GROUND_H - lip, m.at(0.56))
    for i in range(4):
        c.rect(0, i, BAND_W, 1, mix(m.at(0.60), shift(m.base, -0.5), 0.55 - i * 0.13))
    # The field is lit, not flat: brighter toward the horizon where it catches
    # the sky, falling off to the bottom of the screen, which is in the
    # viewer's own shadow. A single flat green is the one thing that will
    # always read as a slab of paper however good everything standing on it is.
    for y in range(lip, GROUND_H):
        t = (y - lip) / max(1, GROUND_H - lip - 1)
        c.rect(0, y, BAND_W, 1, mix(m.at(0.58), m.at(0.42), t ** 0.8))

    rng = random.Random(seed_of(zone, 'ground') & 0xFFFF)
    turf = Canvas(BAND_W, GROUND_H, ART_SCALE)
    ts = Shaded(turf)
    blade_m = m.recolour(shift(m.base, -0.10)).matte(rim=0.5)
    # Grass in clumps, not single scratches. A scratch one pixel wide survives
    # neither the downsample nor the eye; three blades fanning out of one root
    # read as a tuft at any size, and a field of tufts reads as grass.
    for _ in range(34):
        x = rng.uniform(0, BAND_W)
        y = rng.uniform(lip + 3, GROUND_H - 1)
        k = 0.7 + (y - lip) / (GROUND_H - lip) * 0.9
        for j in (-1, 0, 1):
            lean = j * rng.uniform(1.4, 2.6)
            ts.capsule(x, y, x + lean * k, y - (4.0 + abs(j) * -1.1 + rng.uniform(0, 1.6)) * k,
                       1.7 * k, 0.5 * k, blade_m)
    c.blit(turf)

    # Things standing *on* the field. What fills a scene is objects, not
    # texture - but they are lit like everything else now, and the pale stalk
    # they used to be drawn with was so close to white that at game size a
    # toadstool read as a stray blank pixel on the grass.
    litter = Canvas(BAND_W, GROUND_H, ART_SCALE)
    ls = Shaded(litter)
    small = {
        "meadows": "toadstool", "thornwood": "toadstool", "crypt": "bone",
        "wastes": "stone", "frostpeak": "stone", "abyss": "shell",
        "spire": "shard", "throne": "shard", "dunes": "stone",
        "marsh": "toadstool", "cavern": "shard", "skyreach": "stone",
        "necropolis": "bone", "dreamveil": "shard",
    }[zone]
    cap = ramp(GROUND_PROP[zone]).finish(gloss=0.22, sharp=0.4, rim=0.85)
    stalk = Ramp(mix(shift(m.base, 0.26), hex_to_rgba("#ddd6c4"), 0.5)
                 ).matte(rim=0.7)
    stone = Ramp(mix(shift(m.base, -0.14), hex_to_rgba("#8e8d9c"), 0.5)
                 ).finish(gloss=0.08, sharp=0.45, rim=0.7)
    for i in range(7):
        x = i * (BAND_W / 7) + rng.randint(4, 30)
        y = rng.randrange(lip + 6, GROUND_H - 3)
        k = 1.0 + ((i * 7) % 5) * 0.18
        _contact(c, x, y + 0.5, 5.0 * k, 1.7 * k, 0.40)
        if small == "toadstool":
            ls.capsule(x, y, x + 0.6 * k, y - 4.4 * k, 2.2 * k, 1.8 * k, stalk)
            ls.sphere(x + 0.6 * k, y - 4.6 * k, 4.2 * k, 2.8 * k, cap, squash=0.8)
        elif small == "bone":
            ls.capsule(x - 4 * k, y - 1 * k, x + 4 * k, y - 1.4 * k, 2.2 * k, 2.2 * k, cap)
            for e in (-4, 4):
                ls.sphere(x + e * k, y - 1.2 * k, 1.9 * k, 1.9 * k, cap)
        elif small == "stone":
            ls.sphere(x, y - 1.4 * k, 4.4 * k, 2.8 * k, stone, squash=0.85)
            ls.sphere(x + 3.2 * k, y - 0.6 * k, 2.2 * k, 1.5 * k, stone, squash=0.85, bias=-0.07)
        elif small == "shell":
            ls.sphere(x, y - 2 * k, 3.6 * k, 3.6 * k, cap, squash=0.9)
            for j in range(3):
                ls.capsule(x - 3 * k + j * 3 * k, y - 4.6 * k, x - 3.4 * k + j * 3 * k, y,
                           1.2 * k, 1.0 * k, cap.recolour(shift(cap.base, -0.22)))
        else:                                    # shard
            ls.slab([(x, y - 8 * k), (x + 2.6 * k, y - 3 * k), (x + 1.2 * k, y)],
                    cap, normal=(0.5, -0.3, 0.81), edge_light=False)
            ls.slab([(x, y - 8 * k), (x - 2.6 * k, y - 3 * k), (x - 1.2 * k, y)],
                    cap, normal=(-0.6, -0.3, 0.74), edge_light=False, bias=0.08)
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
    rng = random.Random(seed_of(zone, 'frame') & 0xFFFF)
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
            #
            # Silhouette is all this band has - it is unlit by design - so the
            # shape has to do the work. A stack of smooth ellipses reads as a
            # dark cloud; the same mass with a ragged border reads as foliage,
            # and the border is the entire difference.
            def clump(lx: float, ly: float, r: float) -> None:
                c.ellipse(lx, ly, r * 1.2, r * 0.78, dark)
                for _ in range(9):
                    a = rng.uniform(0, math.tau)
                    d = rng.uniform(0.74, 1.08)
                    rr = r * rng.uniform(0.18, 0.40)
                    c.ellipse(lx + math.cos(a) * r * 1.12 * d,
                              ly + math.sin(a) * r * 0.72 * d, rr, rr * 0.86, dark)

            for i in range(7):
                t = i / 6
                clump(ox + side * (4 + t * 62), 6 + t * 46 + rng.uniform(-5, 5), 30 - t * 13)
            for i in range(5):
                t = i / 4
                clump(ox + side * (2 + t * 54),
                      FRAME_H - 4 - t * 40 + rng.uniform(-6, 6), 34 - t * 15)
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
