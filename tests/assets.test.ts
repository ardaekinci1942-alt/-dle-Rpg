/**
 * Art/data contract.
 *
 * Enemy ids, item base icons and zone ids are all filenames on disk. Nothing
 * in TypeScript enforces that, so a renamed enemy would ship as a magenta
 * placeholder box and nobody would notice until a player reached that zone.
 * These tests read the manifest the art pipeline writes and assert that every
 * id the game references has a texture behind it.
 */

import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import { ENEMIES } from '../src/data/enemies';
import { ITEM_BASES } from '../src/data/items';
import { ZONES } from '../src/data/zones';
import { TALENTS } from '../src/data/skills';
import { ASCENSION_BONUSES } from '../src/game/character';
import { CLIPS, FRAME_COUNT, FRAME_SIZE } from '../src/render/anim';
import { readPalettePng } from './png';

const ASSETS = join(__dirname, '..', 'public', 'assets');
const MANIFEST = join(ASSETS, 'manifest.json');

interface Manifest {
  enemies: { id: string; zone: string; boss: boolean }[];
  icons: string[];
  zones: string[];
  hero: { tiers: string[]; weapons: string[] };
}

const manifest: Manifest = JSON.parse(readFileSync(MANIFEST, 'utf8'));
const enemyIds = new Set(manifest.enemies.map((e) => e.id));
const icons = new Set(manifest.icons);
const zones = new Set(manifest.zones);

const fileExists = (relative: string) => existsSync(join(ASSETS, relative));

describe('every enemy has a sprite', () => {
  it('is listed in the manifest', () => {
    const missing = ENEMIES.filter((e) => !enemyIds.has(e.id)).map((e) => e.id);
    expect(missing).toEqual([]);
  });

  it('exists on disk', () => {
    const missing = ENEMIES.filter((e) => !fileExists(`sprites/${e.id}.png`)).map((e) => e.id);
    expect(missing).toEqual([]);
  });

  it('has no orphaned sprites the game never spawns', () => {
    const known = new Set(ENEMIES.map((e) => e.id));
    expect(manifest.enemies.filter((e) => !known.has(e.id)).map((e) => e.id)).toEqual([]);
  });

  it('gives every zone exactly one boss and at least three others', () => {
    for (const zone of ZONES) {
      const inZone = ENEMIES.filter((e) => e.zone === zone.id);
      expect(inZone.filter((e) => e.boss).length, `${zone.id} bosses`).toBe(1);
      expect(inZone.filter((e) => !e.boss).length, `${zone.id} trash`).toBeGreaterThanOrEqual(3);
    }
  });
});

describe('every icon a screen asks for exists', () => {
  it('covers item bases', () => {
    const missing = ITEM_BASES.filter((b) => !icons.has(b.icon)).map((b) => b.icon);
    expect(missing).toEqual([]);
  });

  it('covers talent icons', () => {
    const missing = TALENTS.filter((t) => !icons.has(t.icon)).map((t) => `${t.id}:${t.icon}`);
    expect(missing).toEqual([]);
  });

  it('covers ascension icons', () => {
    const missing = Object.values(ASCENSION_BONUSES)
      .filter((b) => !icons.has(b.icon)).map((b) => b.icon);
    expect(missing).toEqual([]);
  });

  it('covers the currency and navigation icons the shell uses', () => {
    for (const name of ['gold', 'shard', 'lootbox', 'scroll', 'sword', 'chest', 'staff']) {
      expect(icons.has(name), `missing icon ${name}`).toBe(true);
      expect(fileExists(`icons/${name}.png`), `missing file ${name}.png`).toBe(true);
    }
  });
});

describe('every zone has a full set of parallax bands', () => {
  it('is listed in the manifest', () => {
    const missing = ZONES.filter((z) => !zones.has(z.id)).map((z) => z.id);
    expect(missing).toEqual([]);
  });

  it('has sky, far, mid, ground and frame on disk', () => {
    const missing: string[] = [];
    for (const zone of ZONES) {
      for (const band of ['sky', 'far', 'mid', 'ground', 'frame']) {
        const path = `zones/${zone.id}_${band}.png`;
        if (!fileExists(path)) missing.push(path);
      }
    }
    expect(missing).toEqual([]);
  });
});

describe('the hero has art for every gear tier and weapon class', () => {
  it('has a sprite per tier', () => {
    for (const tier of manifest.hero.tiers) {
      expect(fileExists(`sprites/hero_${tier}.png`), tier).toBe(true);
    }
  });

  it('has an overlay for every weapon class an item base can ask for', () => {
    const needed = new Set(ITEM_BASES.map((b) => b.art).filter(Boolean) as string[]);
    for (const art of needed) {
      expect(manifest.hero.weapons.includes(art), `manifest missing weapon_${art}`).toBe(true);
      expect(fileExists(`sprites/weapon_${art}.png`), `file missing weapon_${art}.png`).toBe(true);
    }
  });
});

describe('animation contract', () => {
  it('the runtime clip table matches the art pipeline', () => {
    const anim = (manifest as unknown as {
      animation: { size: number; frames: number; clips: { name: string; frames: number; fps: number; loop: boolean }[] };
    }).animation;

    expect(anim, 'manifest has no animation block').toBeDefined();
    expect(anim.size).toBe(FRAME_SIZE);
    expect(anim.frames).toBe(FRAME_COUNT);
    // Order matters as much as content: the runtime indexes into the strip by
    // summing the clips before it.
    expect(anim.clips.map((c) => c.name)).toEqual(CLIPS.map((c) => c.name));
    expect(anim.clips.map((c) => c.frames)).toEqual(CLIPS.map((c) => c.frames));
    expect(anim.clips.map((c) => c.fps)).toEqual(CLIPS.map((c) => c.fps));
  });

  it('the art pipeline draws from a stable seed, never Python\'s hash()', () => {
    // `hash("meadows")` is a different number in every Python process, so
    // every `random.Random(hash(...))` in the pipeline laid a zone's props,
    // clouds and litter out afresh on each run and reseeded every creature's
    // coat. The art was never reproducible, and because all 176 files moved
    // on every run, no diff of public/assets has ever shown what a change
    // actually did. `seed_of` is crc32 and stable; this fails if anything
    // reaches for the built-in again.
    const tools = join(__dirname, '..', 'tools', 'art');
    for (const file of readdirSync(tools).filter((f) => f.endsWith('.py'))) {
      // Prose is allowed to name it; code is not. Docstrings and comments
      // come out first, and this file's own rule is explained in both.
      const body = readFileSync(join(tools, file), 'utf8')
        .replace(/"""[\s\S]*?"""/g, '')
        .split('\n')
        .filter((line) => !line.trimStart().startsWith('#'))
        .join('\n');
      expect(body, `${file} seeds randomness from Python's per-process hash()`)
        .not.toMatch(/[^_\w]hash\(/);
    }
  });

  it('every character sheet is wide enough to hold every frame', async () => {
    const { imageSize } = await import('./helpers/imageSize');
    const sheets = [
      ...ENEMIES.map((e) => `sprites/${e.id}.png`),
      ...manifest.hero.tiers.map((t) => `sprites/hero_${t}.png`),
      ...manifest.hero.weapons.map((w) => `sprites/weapon_${w}.png`),
    ];
    for (const path of sheets) {
      const { width, height } = imageSize(join(ASSETS, path));
      expect(width, `${path} is not a full strip`).toBe(FRAME_SIZE * FRAME_COUNT);
      expect(height, `${path} is the wrong height`).toBe(FRAME_SIZE);
    }
  });
});

describe('a backdrop gradient keeps its levels', () => {
  // The meadows sky went into the quantiser with 112 levels down its gradient
  // and came out of it with six, which is five hard steps across the widest
  // surface in the game. Nothing caught it: the file was the right size, the
  // right dimensions, and carried a full 255-entry palette - the entries were
  // simply all spent on the clouds. The only way to see it is to look at the
  // pixels, so this reads them.
  const SKY_MIN = 40;
  const GROUND_MIN = 24;

  const levels = (file: string): number => {
    const im = readPalettePng(join(ASSETS, 'zones', file));
    expect(im, `${file} is not an 8-bit palette PNG`).not.toBeNull();
    // The clearest column wins: clouds and props sit over some of them, and
    // the gradient is global so any clear column carries all of it.
    let best = 0;
    for (const x of [1, 5, 11, 97, 313]) {
      if (x >= im!.width) continue;
      const seen = new Set<string>();
      for (let y = 0; y < im!.height; y++) seen.add(im!.at(x, y));
      best = Math.max(best, seen.size);
    }
    return best;
  };

  for (const zone of ZONES) {
    it(`${zone.id} keeps a smooth sky and ground`, () => {
      expect(levels(`${zone.id}_sky.png`)).toBeGreaterThanOrEqual(SKY_MIN);
      expect(levels(`${zone.id}_ground.png`)).toBeGreaterThanOrEqual(GROUND_MIN);
    });
  }
});
