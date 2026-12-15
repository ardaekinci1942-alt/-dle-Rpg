"""Shared colour language for the whole game."""
from __future__ import annotations

from pixel import Ramp, hex_to_rgba, ramp

# -- UI -------------------------------------------------------------------
# -- rarity ---------------------------------------------------------------
# Six tiers. Hue climbs from neutral grey to a hot magenta so that a glance at
# an item's frame is enough to read its tier, even for colour-blind players the
# brightness ramp stays monotonic.
RARITY_COLORS: dict[str, str] = {
    "common": "#9aa4b2",
    "uncommon": "#5fd17a",
    "rare": "#4aa3f0",
    "epic": "#b06ef2",
    "legendary": "#f0a13a",
    "mythic": "#ff4d6d",
}


# -- materials ------------------------------------------------------------
# Pitched bright and saturated on purpose. Flat cel tones with a heavy ink
# line eat a lot of a colour's life - the line takes the edges and the shadow
# tone takes the rest - so a muted hex that looked right under five-band
# shading comes out grey here.
MATERIALS: dict[str, str] = {
    "steel": "#a8b6d0",
    "iron": "#7d8598",
    "bronze": "#cf8442",
    "gold": "#f5bd3e",
    "leather": "#a4682f",
    "cloth": "#5566a8",
    # The hero's own three. Every tier used to dress in one material for the
    # tunic, the belt and the trousers alike, and since that material was
    # `leather` the whole figure - skin included, which is the same hue a
    # shade lighter - came out as one tan mass with a sword on it. A
    # character reads by its values before it reads by its drawing.
    "tunic": "#b4553c",
    "trouser": "#3f4a6b",
    "boot": "#54351e",
    "wood": "#8a5a2e",
    "bone": "#efe8cf",
    "flesh": "#f0a878",
    "flesh_pale": "#e0cadd",
    "flesh_green": "#8ac95f",
    "flesh_grey": "#9aa3b8",
    "fur_brown": "#a56b38",
    "fur_grey": "#868ea0",
    "fur_white": "#eef3fb",
    "slime": "#4fdc95",
    "chitin": "#584c74",
    "stone": "#8e8d9c",
    "obsidian": "#3d3358",
    "ember": "#ff7433",
    "frost": "#7fe2ff",
    "void": "#8f52f0",
    "arcane": "#4ff0d8",
    "blood": "#d63a56",
    "shadow": "#463c66",
}


#: Sentinel used by creature specs for "this creature wears no armour / no
#: robe". Callers resolve every material up front, so it has to resolve to a
#: real ramp even though the guarded draw calls never paint with it.
NO_MATERIAL = "none"


def mat(name: str) -> Ramp:
    if name == NO_MATERIAL:
        return ramp("#000000")
    return ramp(MATERIALS[name])


# -- zone atmospheres -----------------------------------------------------
# sky_top, sky_bottom, far hills, near ground, fog tint
# Pitched bright: the whole game is flat cartoon art with a heavy ink line, and
# a muted backdrop behind a saturated cast reads as fog rather than as a place.
# Each zone still owns a hue - green meadow, sour thornwood, violet crypt - so
# travelling somewhere new is visible before the name is read.
ZONE_SKIES: dict[str, tuple[str, str, str, str, str]] = {
    "meadows": ("#49d6c2", "#a5f0e0", "#59c46a", "#7ad45c", "#d8fff4"),
    "thornwood": ("#2f7a5c", "#6fc48a", "#2f7a4a", "#3f9450", "#a8f0be"),
    "dunes": ("#e09a34", "#ffdfa2", "#b8763c", "#d9a95e", "#fff0c0"),
    "crypt": ("#3b3160", "#6a5c9c", "#453a70", "#332a55", "#a898e0"),
    "marsh": ("#3f6e52", "#8fc48a", "#3d6a4a", "#5b8a5c", "#c8f0b8"),
    "wastes": ("#8a2f22", "#f0803c", "#a03c26", "#c25a30", "#ffb070"),
    "cavern": ("#123a4a", "#2f8a94", "#1d5a66", "#2a6a70", "#6ff0e0"),
    "frostpeak": ("#6fa8e0", "#dff0ff", "#9dc0e8", "#cfe6f8", "#f4fbff"),
    "skyreach": ("#3f8ad8", "#cfe4ff", "#7fa8e0", "#b8d4f4", "#fff4d0"),
    "abyss": ("#0d3a52", "#1f7896", "#155068", "#0f3e52", "#5ae4f5"),
    "necropolis": ("#4a1424", "#a03248", "#5c1e30", "#3d1622", "#ff6a80"),
    "spire": ("#4a2e78", "#8a5cc8", "#5c3f96", "#42306e", "#c89aff"),
    "dreamveil": ("#2f5a6e", "#5fc0b8", "#3a6e78", "#2c5460", "#a8ffe8"),
    "throne": ("#2a1244", "#6a2280", "#3d1c60", "#2a1244", "#ff7ae8"),
}
