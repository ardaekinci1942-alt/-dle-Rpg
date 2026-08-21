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

- **Auto-battle across 8 zones** with 40 enemies, a boss guarding every stage,
  and traits (armoured, swift, brute, caster, evasive, regenerating) that make
  a zone's roster play differently rather than just hit harder.
- **Loot with real randomness**: six rarity tiers, 9 equipment slots, 16 item
  bases and 22 affixes. Magic find amplifies the upper tiers rather than
  shaving common drops, and affix magnitude is skewed low so a near-perfect
  roll is the rare event.
- **Talents**: passive ranks plus auto-cast abilities on cooldown — power
  strikes, bleeds, spell bolts, heals and temporary battle buffs.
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
```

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
