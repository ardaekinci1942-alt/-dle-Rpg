"""Shared colour language for the whole game."""
from __future__ import annotations

from pixel import Ramp, hex_to_rgba, ramp

# -- UI -------------------------------------------------------------------
INK = hex_to_rgba("#120f1c")
INK_SOFT = hex_to_rgba("#1d1830")
PARCHMENT = hex_to_rgba("#e8dcc0")
GOLD = hex_to_rgba("#e8b64c")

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

RARITY_ORDER = list(RARITY_COLORS)


def rarity_ramp(name: str) -> Ramp:
    return ramp(RARITY_COLORS[name])


# -- materials ------------------------------------------------------------
MATERIALS: dict[str, str] = {
    "steel": "#8f9bb3",
    "iron": "#6d7484",
    "bronze": "#b5763f",
    "gold": "#e0ad3f",
    "leather": "#8a5a34",
    "cloth": "#4f5b8c",
    "wood": "#6b4a2c",
    "bone": "#ddd6c0",
    "flesh": "#d99a72",
    "flesh_pale": "#c8b8c9",
    "flesh_green": "#7bab5c",
    "flesh_grey": "#8d93a3",
    "fur_brown": "#8b5f3a",
    "fur_grey": "#767d8c",
    "fur_white": "#dfe6f0",
    "slime": "#57c98a",
    "chitin": "#4a4258",
    "stone": "#7b7a86",
    "obsidian": "#332c46",
    "ember": "#f2662f",
    "frost": "#7fd4f0",
    "void": "#7a4ad1",
    "arcane": "#5ee0d0",
    "blood": "#b2334a",
    "shadow": "#3b3350",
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
ZONE_SKIES: dict[str, tuple[str, str, str, str, str]] = {
    "meadows": ("#7fc4e8", "#cfeaf2", "#6ba85f", "#4f8a45", "#d8f0ff"),
    "thornwood": ("#2f4a3c", "#5c7a55", "#2c4436", "#22331f", "#9fd0a8"),
    "crypt": ("#241f33", "#3d3550", "#2a2438", "#1a1626", "#8f7fc0"),
    "wastes": ("#4a1e1c", "#a8442a", "#5c2820", "#3a1a16", "#ff9a5c"),
    "frostpeak": ("#5f86b8", "#cfe6f5", "#8fa8c8", "#c8dcec", "#eaf6ff"),
    "abyss": ("#07202e", "#0f4258", "#0a2c3c", "#061a24", "#3fd0e8"),
    "spire": ("#2a1e46", "#5b3d86", "#3a2a5e", "#241a3c", "#b07ff0"),
    "throne": ("#120a20", "#3a1450", "#20103a", "#0c0618", "#ff5ce0"),
}
