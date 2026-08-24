/**
 * Smithy operations: buying upgrades, enhancing gear, salvaging and reforging.
 *
 * Every function here validates before it spends. The UI disables what cannot
 * be afforded, but the state is the authority - a stale panel or an imported
 * save must never be able to take gold without giving the upgrade.
 */

import { Rng, hashString } from '../core/rng';
import { BASE_BY_ID, type Item, RARITY, RARITY_INDEX, itemQuality } from '../data/items';
import {
  FORGE_BY_ID, MAX_PLUS, affordableLevels, bulkCost, enhanceDust, enhanceGold,
  reforgeCost, salvageYield, upgradeCost,
} from '../data/upgrades';
import { rollAffixes } from './loot';
import type { GameState } from './state';

export type SmithyResult =
  | { ok: true }
  | { ok: false; reason: 'gold' | 'dust' | 'essence' | 'max' | 'missing' };

// --------------------------------------------------------------------------
// permanent upgrades
// --------------------------------------------------------------------------
export function forgeLevel(state: GameState, id: string): number {
  return state.forge[id] ?? 0;
}

export function nextUpgradeCost(state: GameState, id: string): number {
  const def = FORGE_BY_ID[id];
  if (!def) return Infinity;
  return upgradeCost(def, forgeLevel(state, id));
}

/** Buys `count` levels, or as many as gold allows when `count` is 'max'. */
export function buyUpgrade(state: GameState, id: string, count: number | 'max' = 1): SmithyResult {
  const def = FORGE_BY_ID[id];
  if (!def) return { ok: false, reason: 'missing' };

  const level = forgeLevel(state, id);
  if (level >= def.maxLevel) return { ok: false, reason: 'max' };

  const levels = count === 'max'
    ? affordableLevels(def, level, state.gold)
    : Math.min(count, def.maxLevel - level);
  if (levels <= 0) return { ok: false, reason: 'gold' };

  const cost = bulkCost(def, level, levels);
  if (cost > state.gold) return { ok: false, reason: 'gold' };

  state.gold -= cost;
  state.forge[id] = level + levels;
  state.lifetime.goldSpent += cost;
  return { ok: true };
}

// --------------------------------------------------------------------------
// enhancement
// --------------------------------------------------------------------------
export function enhanceCosts(item: Item): { gold: number; dust: number } {
  const plus = item.plus ?? 0;
  return { gold: enhanceGold(item.ilvl, plus), dust: enhanceDust(plus) };
}

/**
 * Raises an item's `+N`.
 *
 * Deliberately cannot fail. A failure chance is the standard way to make this
 * a gold sink, but in a game that plays itself while the player is away, a
 * coin flip that destroys progress they did not watch is a bad trade for the
 * tension it buys. The rising cost does the same job honestly.
 */
export function enhance(state: GameState, item: Item): SmithyResult {
  const plus = item.plus ?? 0;
  if (plus >= MAX_PLUS) return { ok: false, reason: 'max' };

  const { gold, dust } = enhanceCosts(item);
  if (state.gold < gold) return { ok: false, reason: 'gold' };
  if (state.materials.dust < dust) return { ok: false, reason: 'dust' };

  state.gold -= gold;
  state.materials.dust -= dust;
  state.lifetime.goldSpent += gold;
  item.plus = plus + 1;
  return { ok: true };
}

// --------------------------------------------------------------------------
// salvage
// --------------------------------------------------------------------------
export function salvagePreview(item: Item): { dust: number; essence: number } {
  const yields = salvageYield(item.ilvl, RARITY_INDEX[item.rarity]);
  // Enhancement is not recovered, but it is not thrown away either.
  const bonus = 1 + (item.plus ?? 0) * 0.15;
  return {
    dust: Math.round(yields.dust * bonus),
    essence: Math.round(yields.essence * bonus),
  };
}

export function salvage(state: GameState, uid: string): { dust: number; essence: number } | null {
  const index = state.inventory.findIndex((i) => i.uid === uid);
  if (index < 0) return null;
  const [item] = state.inventory.splice(index, 1);

  const gain = salvagePreview(item);
  state.materials.dust += gain.dust;
  state.materials.essence += gain.essence;
  state.lifetime.itemsSalvaged++;
  return gain;
}

/** Breaks every unlocked item at or below `maxRarity` that is not part of a set. */
export function salvageBelow(state: GameState, maxRarity: string):
{ count: number; dust: number; essence: number } {
  const limit = RARITY_INDEX[maxRarity as keyof typeof RARITY_INDEX] ?? 0;
  let dust = 0;
  let essence = 0;
  let count = 0;

  state.inventory = state.inventory.filter((item) => {
    if (item.locked || item.set || item.unique) return true;
    if (RARITY_INDEX[item.rarity] > limit) return true;
    const gain = salvagePreview(item);
    dust += gain.dust;
    essence += gain.essence;
    count++;
    return false;
  });

  state.materials.dust += dust;
  state.materials.essence += essence;
  state.lifetime.itemsSalvaged += count;
  return { count, dust, essence };
}

// --------------------------------------------------------------------------
// reforge
// --------------------------------------------------------------------------
export function reforgePrice(item: Item): number {
  return reforgeCost(item.ilvl, RARITY_INDEX[item.rarity]);
}

/**
 * Re-rolls every affix on an item, keeping its base, rarity and level.
 *
 * The escape hatch for a mythic that rolled the wrong modifiers - the single
 * most common way an ARPG drop becomes a disappointment.
 */
export function reforge(state: GameState, item: Item): SmithyResult {
  const base = BASE_BY_ID[item.base];
  if (!base) return { ok: false, reason: 'missing' };

  const price = reforgePrice(item);
  if (state.materials.essence < price) return { ok: false, reason: 'essence' };

  state.materials.essence -= price;
  state.lifetime.reforges++;

  // Its own stream, seeded from the item and how many times it has been
  // reforged, so a replayed save produces the same result.
  const rng = new Rng(hashString(`${state.seed}:reforge:${item.uid}:${state.lifetime.reforges}`));
  item.affixes = rollAffixes(rng, base.slot, item.ilvl, item.affixes.length,
                             RARITY[item.rarity].rollFloor);
  return { ok: true };
}

/** Average roll quality, shown next to the reforge button. */
export function qualityOf(item: Item): number {
  return itemQuality(item);
}
