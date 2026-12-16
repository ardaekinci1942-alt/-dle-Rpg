#!/usr/bin/env python3
"""Render every game asset into public/assets/.

Run with `npm run art`. Output is deterministic, so regenerating after a tweak
produces a clean diff instead of noise. A manifest.json is written alongside the
images; the TypeScript test suite reads it to prove that every enemy, item and
zone referenced by the game actually has art on disk.
"""
from __future__ import annotations

import json
import os
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))

import scenery
from forge import (
    CLIPS, FRAME_COUNT, HERO_TIERS, Pose, SIZE as SPRITE_SIZE, Spec, hero_weapon,
    paint_hero, pose_for, render_strip,
)
from pixel import ART_SCALE, SUPERSAMPLE, Canvas
from icons import ICONS
from palette import ZONE_SKIES

ROOT = Path(__file__).resolve().parents[2]
OUT = ROOT / "public" / "assets"


# --------------------------------------------------------------------------
# the bestiary: visual specs only. Combat numbers live in src/data/enemies.ts;
# the ids are the contract between the two and are checked by a unit test.
# --------------------------------------------------------------------------
BESTIARY: dict[str, list[Spec]] = {
    "meadows": [
        Spec("green_slime", "blob", skin="slime", eye="#16351f"),
        Spec("meadow_rat", "beast", skin="fur_grey", tail="whip", eye="#ff9a5c",
             scale=0.72, tex="fur", build="rodent"),
        Spec("wild_boar", "beast", skin="fur_brown", tail="bushy", horns=1, eye="#ffd45c",
             scale=0.95, tex="fur", build="boar"),
        Spec("road_bandit", "humanoid", skin="flesh", cloth="leather", metal="none",
             weapon="dagger", hood=True, eye="#ff6b7f", tex="cloth"),
        Spec("bandit_chief", "humanoid", skin="flesh", cloth="leather", metal="iron",
             accent="bronze", weapon="axe", eye="#ff4d4d", scale=1.08, boss=True),
    ],
    "thornwood": [
        Spec("dire_wolf", "beast", skin="fur_grey", tail="bushy", eye="#8fd4ff",
             scale=0.9, tex="fur", build="wolf"),
        Spec("goblin_raider", "humanoid", skin="flesh_green", cloth="leather", metal="none",
             weapon="club", eye="#ffd45c", scale=0.82, tex="cloth"),
        Spec("thorn_sprite", "flyer", skin="flesh_green", wings="insect", accent="arcane",
             eye="#eaff7a", scale=0.8),
        Spec("giant_spider", "arachnid", skin="chitin", eye="#ff4d6d", scale=0.85),
        Spec("goblin_warlord", "humanoid", skin="flesh_green", cloth="leather", metal="bronze",
             accent="gold", weapon="axe", horns=1, eye="#ff8a3c", scale=1.1, boss=True),
    ],
    "dunes": [
        Spec("dust_jackal", "beast", skin="fur_brown", tail="whip", eye="#ffd45c",
             scale=0.86, tex="fur", build="jackal"),
        Spec("sand_creeper", "arachnid", skin="chitin", eye="#ffb04d", scale=0.8),
        Spec("mirage_djinn", "elemental", skin="arcane", eye="#fff0a8", scale=0.9),
        Spec("husk_marauder", "humanoid", skin="flesh_grey", cloth="cloth", metal="none",
             weapon="spear", hood=True, eye="#ffd45c", tex="cloth"),
        Spec("dune_tyrant", "beast", skin="chitin", tail="spade", horns=1, spikes=5,
             eye="#ff8a3c", scale=1.1, tex="scale", boss=True, build="saurian"),
    ],
    "crypt": [
        Spec("restless_skeleton", "undead", cloth="none", weapon="sword", eye="#7fe8ff"),
        Spec("rotting_zombie", "humanoid", skin="flesh_green", cloth="leather", metal="none",
             eye="#d8ff7a", tex="cloth"),
        Spec("crypt_bat", "flyer", skin="chitin", wings="bat", eye="#ff5c6d", scale=0.7),
        Spec("wailing_ghost", "undead", cloth="shadow", hood=True, eye="#b8e8ff", scale=0.95),
        Spec("bone_colossus", "undead", cloth="none", weapon="scythe", crown=True,
             eye="#8affd4", scale=1.18, boss=True),
    ],
    "marsh": [
        Spec("bog_lurker", "aberration", skin="slime", eye="#d8ff7a", eyes=3, scale=0.88),
        Spec("fen_toad", "beast", skin="flesh_green", tail="spade", eye="#ffd45c",
             scale=1.0, tex="scale", build="squat"),
        Spec("swamp_shade", "undead", cloth="shadow", hood=True, eye="#8affd4", scale=0.95),
        Spec("mire_serpent", "beast", skin="chitin", tail="whip", spikes=4, eye="#a8ff5c",
             scale=0.9, tex="scale", build="serpent"),
        Spec("marsh_hierophant", "humanoid", skin="flesh_green", cloth="cloth", metal="bronze",
             accent="arcane", weapon="staff", hood=True, crown=True, eye="#d8ff7a",
             scale=1.12, boss=True),
    ],
    "wastes": [
        Spec("ember_imp", "flyer", skin="ember", wings="bat", horns=1, eye="#ffe08a", scale=0.75),
        Spec("magma_golem", "construct", metal="stone", accent="ember", eye="#ff7a3c",
             aura="ember"),
        Spec("ash_wraith", "undead", cloth="shadow", hood=True, eye="#ff9a3c"),
        Spec("salamander", "beast", skin="ember", tail="whip", spikes=5, eye="#fff0a8",
             scale=0.9, tex="scale", build="saurian"),
        Spec("cinder_drake", "dragon", skin="ember", eye="#fff0a8", aura="ember",
             scale=1.0, boss=True),
    ],
    "cavern": [
        Spec("crystal_crawler", "arachnid", skin="frost", eye="#5ee0d0", scale=0.86),
        Spec("glow_moth", "flyer", skin="chitin", wings="insect", accent="arcane",
             eye="#eaff7a", scale=0.76),
        Spec("geode_golem", "construct", metal="stone", accent="arcane", eye="#5ee0d0",
             aura="arcane"),
        Spec("shard_wisp", "elemental", skin="frost", eye="#d8fff4", scale=0.82),
        Spec("prism_warden", "construct", metal="obsidian", accent="arcane", eye="#8affd4",
             aura="arcane", scale=1.14, boss=True),
    ],
    "frostpeak": [
        Spec("frost_wolf", "beast", skin="fur_white", tail="bushy", eye="#7fd4f0",
             scale=0.92, tex="fur", build="wolf"),
        Spec("ice_shard", "elemental", skin="frost", eye="#d8f6ff", scale=0.85),
        Spec("snow_yeti", "beast", skin="fur_white", horns=1, spikes=4, eye="#5fb4e8",
             scale=1.12, tex="fur", build="bear"),
        Spec("frost_mage", "humanoid", skin="flesh_pale", cloth="frost", metal="none",
             weapon="staff", hood=True, eye="#8fe8ff"),
        Spec("frost_titan", "construct", metal="frost", accent="frost", eye="#d8f6ff",
             aura="frost", scale=1.12, boss=True),
    ],
    "skyreach": [
        Spec("gale_harrier", "flyer", skin="fur_white", wings="feather", eye="#8fd4ff",
             scale=0.82),
        Spec("cloud_ray", "aberration", skin="flesh_pale", eye="#7fd4f0", eyes=2, scale=0.98),
        Spec("storm_herald", "humanoid", skin="flesh_pale", cloth="cloth", metal="none",
             accent="arcane", weapon="staff", eye="#d8f6ff", tex="cloth"),
        Spec("sky_sentinel", "construct", metal="steel", accent="gold", eye="#8fd4ff"),
        Spec("tempest_roc", "dragon", skin="fur_white", eye="#d8f6ff", aura="frost",
             scale=1.06, boss=True),
    ],
    "abyss": [
        Spec("deep_lurker", "aberration", skin="chitin", eye="#3fd0e8", eyes=3, scale=0.85),
        Spec("kraken_spawn", "aberration", skin="void", eye="#5ee0d0", eyes=4),
        Spec("abyss_siren", "humanoid", skin="flesh_pale", cloth="frost", metal="none",
             weapon="staff", eye="#7fffd4", tex="cloth"),
        Spec("angler_horror", "flyer", skin="chitin", wings="insect", accent="arcane",
             eye="#eaff5c", scale=0.95),
        Spec("leviathan", "dragon", skin="frost", eye="#7fffd4", aura="arcane",
             scale=1.05, boss=True),
    ],
    "necropolis": [
        Spec("bone_legionnaire", "undead", cloth="none", weapon="spear", eye="#ff4d6d"),
        Spec("blood_acolyte", "humanoid", skin="flesh_pale", cloth="blood", metal="none",
             weapon="dagger", hood=True, eye="#ff7a8a", tex="cloth"),
        Spec("grave_titan", "construct", metal="bone", accent="blood", eye="#ff4d6d",
             aura="void"),
        Spec("carrion_wing", "flyer", skin="shadow", wings="bat", eye="#ff5c6d", scale=0.78),
        Spec("crimson_lich", "undead", cloth="blood", hood=True, crown=True, weapon="scythe",
             eye="#ff2d55", scale=1.16, boss=True),
    ],
    "spire": [
        Spec("arcane_sentry", "construct", metal="steel", accent="arcane", eye="#5ee0d0",
             aura="arcane"),
        Spec("void_acolyte", "humanoid", skin="flesh_pale", cloth="void", metal="none",
             weapon="staff", hood=True, eye="#c89aff"),
        Spec("mirror_knight", "humanoid", skin="flesh_pale", cloth="obsidian", metal="steel",
             accent="arcane", weapon="sword", eye="#8fd4ff", scale=1.03),
        Spec("rune_wisp", "elemental", skin="arcane", eye="#d8fff4", scale=0.8),
        Spec("archmagus", "humanoid", skin="flesh_pale", cloth="void", metal="none",
             accent="arcane", weapon="staff", hood=True, crown=True, eye="#ff9aff",
             scale=1.12, boss=True),
    ],
    "dreamveil": [
        Spec("dream_eater", "aberration", skin="void", eye="#7fe0c8", eyes=4, scale=0.94),
        Spec("lucid_mirror", "construct", metal="steel", accent="arcane", eye="#d8fff4",
             aura="arcane", scale=1.02),
        Spec("nightmare_steed", "beast", skin="shadow", tail="whip", horns=1, spikes=5,
             eye="#7fe0c8", scale=1.02, tex="fur", build="equine"),
        Spec("veil_weaver", "humanoid", skin="flesh_pale", cloth="arcane", metal="none",
             accent="arcane", weapon="staff", hood=True, eye="#8affd4", tex="cloth"),
        Spec("the_dreamer", "aberration", skin="arcane", eye="#ff9aff", eyes=5, aura="arcane",
             scale=1.14, boss=True),
    ],
    "throne": [
        Spec("void_reaver", "aberration", skin="void", eye="#ff5ce0", eyes=5, aura="void",
             scale=1.02),
        Spec("fallen_seraph", "humanoid", skin="flesh_pale", cloth="void", metal="gold",
             accent="gold", weapon="sword", wings="feather", eye="#fff0a8", scale=1.05),
        Spec("chaos_hound", "beast", skin="shadow", tail="spade", horns=1, spikes=6,
             eye="#ff4d6d", scale=1.0, tex="scale", build="wolf"),
        Spec("star_devourer", "elemental", skin="void", eye="#ff9aff", scale=1.05),
        Spec("aether_sovereign", "dragon", skin="void", eye="#ff5ce0", aura="void",
             scale=1.08, boss=True),
    ],
}

HERO_WEAPONS = ["sword", "axe", "mace", "dagger", "spear", "bow", "staff"]
#: Item-base weapon class -> held-weapon painter. Every class now has its own.
WEAPON_ART = {"sword": "sword", "axe": "axe", "mace": "mace", "dagger": "dagger",
              "spear": "spear", "bow": "bow", "staff": "staff"}


def ensure(path: Path) -> Path:
    path.mkdir(parents=True, exist_ok=True)
    return path


#: What `--only` understands, besides the key of any single enemy.
SECTIONS = ("enemies", "hero", "icons", "zones", "ui")


def main(argv: list[str] | None = None) -> int:
    """Renders every asset, or with `--only`, some of them.

    A full run is about an hour, and most changes touch one corner of the
    pipeline: there is no reason to repaint seventy creature sheets to change
    a tree. `--only` takes section names and bare enemy keys, e.g.
    `--only zones,hero` or `--only road_bandit,goblin_raider`.

    The manifest is written in full either way - it is built from the data,
    not from the files on disk - so a partial run still leaves a consistent
    `manifest.json`. What a partial run must not do is pass for a whole one,
    so it prints what it skipped.
    """
    argv = sys.argv[1:] if argv is None else argv
    only: set[str] = set()
    for i, a in enumerate(argv):
        if a == "--only" and i + 1 < len(argv):
            only = {t.strip() for t in argv[i + 1].split(",") if t.strip()}
        elif a.startswith("--only="):
            only = {t.strip() for t in a.split("=", 1)[1].split(",") if t.strip()}
    keys = {s.key for group in BESTIARY.values() for s in group}
    unknown = only - set(SECTIONS) - keys
    if unknown:
        print(f"unknown --only target(s): {', '.join(sorted(unknown))}")
        print(f"sections: {', '.join(SECTIONS)}; or any enemy key")
        return 2

    def wanted(section: str, key: str | None = None) -> bool:
        if not only:
            return True
        return section in only or (key is not None and key in only)

    manifest: dict[str, object] = {"enemies": [], "icons": [], "zones": [], "hero": {}}

    sprites = ensure(OUT / "sprites")
    icons_dir = ensure(OUT / "icons")
    zones_dir = ensure(OUT / "zones")
    ui_dir = ensure(OUT / "ui")

    # Every creature ships as one horizontal spritesheet holding all clips, so
    # the runtime plays animation by picking a source rectangle rather than
    # loading a file per frame.
    manifest["animation"] = {
        # Source pixels per frame, which the supersample makes larger than
        # the logical size the painters draw in.
        # What lands in the file, not what was rendered: painters draw at
        # ART_SCALE and `save` throws SUPERSAMPLE of it away again.
        "size": SPRITE_SIZE * ART_SCALE // SUPERSAMPLE,
        "frames": FRAME_COUNT,
        "clips": [{"name": c.name, "frames": c.frames, "fps": c.fps, "loop": c.loop}
                  for c in CLIPS],
    }

    # -- enemies ----------------------------------------------------------
    count = 0
    for zone, specs in BESTIARY.items():
        for spec in specs:
            if wanted("enemies", spec.key):
                render_strip(spec).save(str(sprites / f"{spec.key}.png"))
                count += 1
            manifest["enemies"].append({"id": spec.key, "zone": zone, "boss": spec.boss})
    if count:
        print(f"  {count} enemy sheets ({FRAME_COUNT} frames each)")

    # -- hero -------------------------------------------------------------
    def strip(paint) -> Canvas:
        out = Canvas(SPRITE_SIZE * FRAME_COUNT, SPRITE_SIZE, ART_SCALE)
        index = 0
        for clip in CLIPS:
            for frame in range(clip.frames):
                # `blit` composites device pixels, so the offset is device too.
                out.blit(paint(pose_for(clip.name, frame, clip.frames)),
                         index * SPRITE_SIZE * ART_SCALE, 0)
                index += 1
        return out

    if wanted("hero"):
        for tier in HERO_TIERS:
            strip(lambda pose, t=tier: paint_hero(t, pose)).save(
                str(sprites / f"hero_{tier.key}.png"))
        for w in HERO_WEAPONS:
            art = WEAPON_ART[w]
            strip(lambda pose, a=art: hero_weapon(a, "steel", "gold", pose)).save(
                str(sprites / f"weapon_{w}.png"))
        print(f"  {len(HERO_TIERS)} hero tiers + {len(HERO_WEAPONS)} weapon overlays")
    manifest["hero"] = {
        "tiers": [t.key for t in HERO_TIERS],
        "weapons": HERO_WEAPONS,
    }

    # -- icons ------------------------------------------------------------
    for key, fn in ICONS.items():
        if wanted("icons"):
            fn().save(str(icons_dir / f"{key}.png"))
        manifest["icons"].append(key)
    if wanted("icons"):
        print(f"  {len(ICONS)} item icons")

    # -- scenery ----------------------------------------------------------
    for zone in ZONE_SKIES:
        if wanted("zones"):
            scenery.make_sky(zone).save(str(zones_dir / f"{zone}_sky.png"))
            scenery.make_far(zone).save(str(zones_dir / f"{zone}_far.png"))
            scenery.make_mid(zone).save(str(zones_dir / f"{zone}_mid.png"))
            scenery.make_ground(zone).save(str(zones_dir / f"{zone}_ground.png"))
            scenery.make_frame(zone).save(str(zones_dir / f"{zone}_frame.png"))
        manifest["zones"].append(zone)
    if wanted("zones"):
        print(f"  {len(ZONE_SKIES)} zone backdrops (4 parallax bands each)")

    # -- ui ---------------------------------------------------------------
    if wanted("ui"):
        emblem = scenery.make_emblem()
        emblem.save(str(ui_dir / "emblem.png"))
        emblem.save(str(ROOT / "public" / "icon-512.png"), scale=6)
        emblem.save(str(ROOT / "public" / "icon-192.png"), scale=2)
        print("  emblem + app icons")

    (OUT / "manifest.json").write_text(json.dumps(manifest, indent=2, sort_keys=True) + "\n")

    total = sum(len(list(d.glob("*.png"))) for d in (sprites, icons_dir, zones_dir, ui_dir))
    if only:
        print(f"\nPARTIAL RUN: only {', '.join(sorted(only))} was repainted; "
              f"everything else on disk is from an earlier run.")
    print(f"\n{total} PNGs in {OUT.relative_to(ROOT)}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
