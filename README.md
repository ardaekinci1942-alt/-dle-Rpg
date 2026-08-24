# Aether Idle

A 2D idle RPG for desktop and mobile. Your hero fights on while you are away —
clearing stages, collecting loot and growing stronger — across eight zones from
the Whispering Meadows to the Aether Throne.

Built as one TypeScript codebase that ships to Steam and desktop through
Electron and to iOS and Android through Capacitor. Every visual in the game —
the hero, all forty enemies, the item icons, the parallax backdrops — is
generated procedurally by the Python pipeline in `tools/art/`.

Available in Turkish and English.

## Playing

```bash
npm install
npm run dev          # http://localhost:5173
```

## What is in it

- **Auto-battle across 8 zones** against packs of up to three, with 40 enemies,
  a boss guarding every stage, and traits (armoured, swift, brute, caster,
  evasive, regenerating) that make a zone's roster play differently rather than
  just hit harder.
- **Loot that rolls twice.** Which affixes appear is only half of it: every
  base declares stat *bands* — including a weapon's swing time — and each drop
  rolls inside them. Two swords of the same rarity and item level differ in how
  fast they swing and how hard they hit, and a quality percentage makes that
  comparable at a glance. Six rarity tiers, 9 slots, 16 bases, 33 affixes.
- **Sets and uniques.** Four sets with 2/4/6-piece bonuses, and eight named
  uniques whose signature modifier comes with a real drawback.
- **Four ways to build.** Fury swings faster and drinks the difference back;
  Precision lands the hit that matters and executes the wounded; Arcana leans
  on abilities and elements — fire burns, cold slows, lightning arcs to the
  pack; Bulwark outlasts and punishes anything that touches it. The character
  sheet names the archetype your gear adds up to.
- **Talents**: passive ranks plus auto-cast abilities on cooldown, grouped into
  the four branches.
- **A smithy that never runs out.** Nine permanent upgrades on a geometric cost
  ladder, gear enhancement to +15, salvage for iron dust and aether essence,
  and reforging to re-roll an item's modifiers when it lands wrong.
- **Contracts.** Three at a time, replaced as you finish them, so there is
  always something specific to be working toward.
- **A story with an ending.** A prologue, a chapter for every zone, and an
  epilogue that explains what ascension actually is.
- **Everything animates.** Idle, walk, attack, hurt and death for every
  creature, with blade arcs, impact rings, ground shockwaves and rarity-coloured
  loot beams.
- **A merchant** with rotating stock keyed to your progress, a paid reroll that
  climbs in price, consumables, and a shard cache that always holds an epic or
  better.
- **Offline progress** measured by running a real window of the live combat
  loop and extrapolating from it, so rewards match what you would actually have
  earned.
- **Ascension**: give up a finished run to convert its depth into permanent
  aether bonuses for the next one.
- **Gear you can see** — the hero's sprite changes across four gear tiers, and
  the weapon in their hand matches what is equipped.

## Building

```bash
npm run build            # typecheck + production bundle into dist/
npm test                 # balance, long-run, i18n and art-contract tests
npm run art              # regenerate every PNG from tools/art/

npm run electron:build   # packaged desktop build into release/
npm run cap:ios          # sync dist/ and open the Xcode project
npm run cap:android      # sync dist/ and open the Android Studio project

npm run bundle           # fold the whole game into one aether-idle.html (0.44 MB)
```

`npm run bundle` produces a single self-contained file with every sprite as a
data URI. It runs from `file://` with no server and no network access at all,
which makes it the easiest way to hand the game to someone.

Mobile builds need the native projects added once, with
`npx cap add ios` / `npx cap add android`.

## Layout

```
tools/art/    procedural art pipeline (Python + Pillow)
public/       generated assets and the web manifest
src/core/     seeded RNG, formatting, persistence, event bus
src/data/     items, affixes, enemies, zones, talents, stats
src/game/     the headless simulation
src/render/   canvas battle stage
src/ui/       screens, components and the design system
electron/     desktop shell
tests/        balance and integrity tests
```

`CLAUDE.md` documents the invariants the code depends on — read it before
changing anything that scales with level or item level.
