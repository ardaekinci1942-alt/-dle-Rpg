/**
 * Loot generation.
 *
 * Every roll goes through the save's seeded `Rng`, so a kill resolved during
 * offline catch-up produces exactly the item it would have produced live.
 *
 * The shape of the randomness is deliberate:
 *   - rarity is a weighted pick whose upper tiers are amplified by magic find,
 *     so magic find compounds where it is felt rather than shaving common
 *     drops by a flat percent;
 *   - affix *choice* is uniform-weighted, but affix *magnitude* is skewed low,
 *     so a near-perfect roll on a good affix is the rare event, not the affix
 *     itself.
 */

import type { Rng } from '../core/rng';
import {
  AFFIXES, type AffixDef, BASE_BY_ID, type BaseSlot, type Item, ITEM_BASES,
  type ItemBase, RARITIES, RARITY, type Rarity, type RolledAffix, SETS, UNIQUES,
} from '../data/items';
import type { EnemyDef } from '../data/enemies';
import { type ZoneDef, levelScale, lootLevel } from '../data/zones';

export interface LootContext {
  rng: Rng;
  /** Monotonic counter used to mint unique item ids. */
  nextUid: () => string;
}

// --------------------------------------------------------------------------
// rarity
// --------------------------------------------------------------------------
/**
 * Magic find multiplies each tier's weight by (1 + mf) raised to the tier
 * index. At mf = 0 the table is untouched; at mf = 1.0 mythic is ~32x more
 * likely relative to common while uncommon barely moves.
 */
export function rarityWeights(magicFind: number): [Rarity, number][] {
  const mf = Math.max(0, magicFind);
  return RARITIES.map((r, i) => [r, RARITY[r].weight * Math.pow(1 + mf, i)] as [Rarity, number]);
}

export function rollRarity(rng: Rng, magicFind: number, floor: Rarity = 'common'): Rarity {
  const floorIndex = RARITIES.indexOf(floor);
  const entries = rarityWeights(magicFind).filter(([r]) => RARITIES.indexOf(r) >= floorIndex);
  return rng.weighted(entries);
}

// --------------------------------------------------------------------------
// affixes
// --------------------------------------------------------------------------
export function eligibleAffixes(slot: BaseSlot, ilvl: number): AffixDef[] {
  return AFFIXES.filter(
    (a) => (!a.minIlvl || ilvl >= a.minIlvl) && (!a.slots || a.slots.includes(slot)),
  );
}

/**
 * Picks `count` distinct affixes and rolls each one's magnitude.
 *
 * The magnitude uses `skewed(1.8)` rather than a flat uniform: the median roll
 * lands around 33% of range, which leaves headroom for a "this one rolled
 * high" moment without inflating the average item.
 */
export function rollAffixes(rng: Rng, slot: BaseSlot, ilvl: number, count: number,
                            floor = 0): RolledAffix[] {
  const pool = eligibleAffixes(slot, ilvl);
  const chosen: RolledAffix[] = [];
  const used = new Set<string>();

  for (let i = 0; i < count && used.size < pool.length; i++) {
    const available = pool.filter((a) => !used.has(a.id));
    if (!available.length) break;
    const def = rng.weighted(available.map((a) => [a, a.weight] as [AffixDef, number]));
    used.add(def.id);
    chosen.push({ id: def.id, roll: floor + (1 - floor) * rng.skewed(1.8) });
  }
  return chosen;
}

// --------------------------------------------------------------------------
// items
// --------------------------------------------------------------------------
export interface RollItemOptions {
  ilvl: number;
  magicFind?: number;
  rarity?: Rarity;
  /** Restrict to a slot family, e.g. when a shop stocks only weapons. */
  slot?: BaseSlot;
  base?: string;
  /** Force a specific named unique. */
  unique?: string;
  /** Skip the set and unique rolls; used where a plain item is wanted. */
  noSpecial?: boolean;
}

/** Chance that a legendary-or-better drop is a named unique instead. */
const UNIQUE_CHANCE = 0.16;
/** Chance that an armour or jewellery drop belongs to a set. */
const SET_CHANCE = 0.14;

/**
 * Rolls the base's own stat bands.
 *
 * This is the randomness the player feels most directly: two swords of the
 * same base, rarity and item level differ in how fast they swing and how hard
 * they hit. Rolls are floored by rarity, so a mythic is never a dud, and drawn
 * with a mild low bias so a near-perfect roll stays an event.
 */
export function rollImplicits(rng: Rng, base: ItemBase, rarity: Rarity): Record<string, number> {
  const floor = RARITY[rarity].rollFloor;
  const draw = () => floor + (1 - floor) * rng.skewed(1.35);

  const rolls: Record<string, number> = {};
  for (const key of Object.keys(base.implicit)) rolls[key] = draw();
  if (base.swing) rolls.swing = draw();
  return rolls;
}

export function rollItem(ctx: LootContext, opts: RollItemOptions): Item {
  const { rng } = ctx;
  const ilvl = Math.max(1, Math.round(opts.ilvl));

  let base: ItemBase;
  if (opts.base && BASE_BY_ID[opts.base]) {
    base = BASE_BY_ID[opts.base];
  } else {
    const pool = ITEM_BASES.filter((b) => !opts.slot || b.slot === opts.slot);
    base = rng.pick(pool.length ? pool : ITEM_BASES);
  }

  const rarity = opts.rarity ?? rollRarity(rng, opts.magicFind ?? 0);
  const item: Item = {
    uid: ctx.nextUid(),
    base: base.id,
    rarity,
    ilvl,
    rolls: rollImplicits(rng, base, rarity),
    affixes: rollAffixes(rng, base.slot, ilvl, RARITY[rarity].affixes,
                         RARITY[rarity].rollFloor),
  };

  if (opts.unique && UNIQUES.some((u) => u.id === opts.unique)) {
    item.unique = opts.unique;
  } else if (!opts.noSpecial && RARITY_ORDER(rarity) >= RARITY_ORDER('legendary')
             && rng.chance(UNIQUE_CHANCE)) {
    const pool = UNIQUES.filter((u) => u.base === base.id);
    if (pool.length) item.unique = rng.pick(pool).id;
  }

  if (!item.unique && !opts.noSpecial) {
    const sets = SETS.filter((s) => s.slots.includes(base.slot));
    if (sets.length && rng.chance(SET_CHANCE * (1 + (opts.magicFind ?? 0) * 0.3))) {
      item.set = rng.pick(sets).id;
    }
  }
  return item;
}

function RARITY_ORDER(rarity: Rarity): number {
  return RARITIES.indexOf(rarity);
}

// --------------------------------------------------------------------------
// kill rewards
// --------------------------------------------------------------------------
/**
 * Base chance that a trash kill drops any item at all.
 *
 * Low on purpose. At one in six the bag filled faster than anyone could read
 * it - twenty-odd items every ten minutes, almost all of them common junk -
 * and a drop that happens constantly is not an event, it is noise. One in
 * fourteen makes the sound of a drop mean something, and what is lost in
 * volume is given back in floor: see `dropFloor`.
 */
const TRASH_DROP_CHANCE = 0.07;

/**
 * The worst rarity a drop can roll, rising with the item's level.
 *
 * A level-two hundred wolf handing over a grey sword is the clearest way a
 * game can say that killing it did not matter. The floor climbs so that the
 * further along the road a kill happens, the less of the rarity table is
 * still junk - without touching the *weights*, so the top of the table stays
 * every bit as rare as it was.
 */
export function dropFloor(ilvl: number): Rarity {
  if (ilvl >= 140) return 'rare';
  if (ilvl >= 60) return 'uncommon';
  return 'common';
}

export interface Drop {
  gold: number;
  xp: number;
  items: Item[];
  shards: number;
}

/** Only the reward-facing stats matter to loot; keeping the surface this small
 *  means a change to combat stats can never silently alter drop rates. */
export interface RewardStats {
  goldFind: number;
  magicFind: number;
  xpGain: number;
}

export function rollDrop(
  ctx: LootContext,
  enemy: EnemyDef,
  zone: ZoneDef,
  stage: number,
  level: number,
  stats: RewardStats,
): Drop {
  const { rng } = ctx;
  const scale = levelScale(level);
  const ilvl = lootLevel(zone, stage);

  const goldBase = 4 * enemy.gold * zone.reward * Math.pow(scale, 0.62);
  const xpBase = 6 * enemy.xp * zone.reward * Math.pow(scale, 0.5);

  const drop: Drop = {
    gold: Math.max(1, Math.round(goldBase * (1 + stats.goldFind) * rng.range(0.85, 1.15))),
    xp: Math.max(1, Math.round(xpBase * (1 + stats.xpGain))),
    items: [],
    shards: 0,
  };

  if (enemy.boss) {
    // Bosses are the reliable source of gear: two guaranteed rolls with a
    // rare floor, plus the currency used for shop rerolls and crafting.
    const count = 2 + (rng.chance(0.35) ? 1 : 0);
    for (let i = 0; i < count; i++) {
      drop.items.push(rollItem(ctx, {
        ilvl,
        magicFind: stats.magicFind,
        rarity: i === 0 ? undefined : rollRarity(rng, stats.magicFind, 'uncommon'),
      }));
    }
    drop.shards = 3 + Math.floor(rng.range(0, 3));
  } else if (rng.chance(TRASH_DROP_CHANCE * (1 + stats.magicFind * 0.35))) {
    drop.items.push(rollItem(ctx, {
      ilvl,
      magicFind: stats.magicFind,
      rarity: rollRarity(rng, stats.magicFind, dropFloor(ilvl)),
    }));
  }

  if (!enemy.boss && rng.chance(0.03)) drop.shards = 1;
  return drop;
}
