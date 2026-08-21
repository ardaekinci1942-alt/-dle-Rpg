/**
 * The Smithy: permanent upgrades, item enhancement, salvage and reforging.
 *
 * This is the loop an idle RPG actually runs on. Gold that only buys the odd
 * shop item is gold with nowhere to go: income climbs, the shop stays a fixed
 * size, and within an hour the number in the corner stops meaning anything.
 * A geometric upgrade ladder absorbs any amount of income and keeps every kill
 * pointed at the next purchase.
 */

import type { StatKey } from './stats';
import { powerCurve } from './zones';

// --------------------------------------------------------------------------
// permanent upgrades
// --------------------------------------------------------------------------
export interface ForgeUpgrade {
  id: string;
  label: string;
  description: string;
  icon: string;
  stat: StatKey;
  /** Added per level. Percent stats only, so the ladder never outruns caps. */
  perLevel: number;
  baseCost: number;
  /** Cost multiplier per level. The whole economy's pacing lives here. */
  growth: number;
  maxLevel: number;
}

export const FORGE_UPGRADES: ForgeUpgrade[] = [
  { id: 'edge', label: 'forge.edge', description: 'forge.edge.desc', icon: 'sword',
    stat: 'attackPct', perLevel: 0.02, baseCost: 60, growth: 1.135, maxLevel: 200 },
  { id: 'plating', label: 'forge.plating', description: 'forge.plating.desc', icon: 'chest',
    stat: 'armorPct', perLevel: 0.02, baseCost: 60, growth: 1.135, maxLevel: 200 },
  { id: 'vigor', label: 'forge.vigor', description: 'forge.vigor.desc', icon: 'potion_health',
    stat: 'maxHpPct', perLevel: 0.02, baseCost: 70, growth: 1.135, maxLevel: 200 },
  { id: 'tempo', label: 'forge.tempo', description: 'forge.tempo.desc', icon: 'gloves',
    stat: 'attackSpeed', perLevel: 0.008, baseCost: 140, growth: 1.16, maxLevel: 90 },
  { id: 'aim', label: 'forge.aim', description: 'forge.aim.desc', icon: 'bow',
    stat: 'critChance', perLevel: 0.004, baseCost: 150, growth: 1.16, maxLevel: 90 },
  { id: 'cruelty', label: 'forge.cruelty', description: 'forge.cruelty.desc', icon: 'dagger',
    stat: 'critDamage', perLevel: 0.04, baseCost: 130, growth: 1.15, maxLevel: 150 },
  { id: 'avarice', label: 'forge.avarice', description: 'forge.avarice.desc', icon: 'gold',
    stat: 'goldFind', perLevel: 0.03, baseCost: 90, growth: 1.145, maxLevel: 150 },
  { id: 'fortune', label: 'forge.fortune', description: 'forge.fortune.desc', icon: 'shard',
    stat: 'magicFind', perLevel: 0.02, baseCost: 110, growth: 1.15, maxLevel: 150 },
  { id: 'study', label: 'forge.study', description: 'forge.study.desc', icon: 'tome',
    stat: 'xpGain', perLevel: 0.03, baseCost: 80, growth: 1.14, maxLevel: 150 },
];

export const FORGE_BY_ID: Record<string, ForgeUpgrade> =
  Object.fromEntries(FORGE_UPGRADES.map((u) => [u.id, u]));

/** Gold for the next level of an upgrade. */
export function upgradeCost(def: ForgeUpgrade, level: number): number {
  return Math.ceil(def.baseCost * Math.pow(def.growth, level));
}

/** Total gold to take an upgrade from `level` to `level + count`. */
export function bulkCost(def: ForgeUpgrade, level: number, count: number): number {
  let total = 0;
  for (let i = 0; i < count; i++) total += upgradeCost(def, level + i);
  return total;
}

/** How many levels `gold` can buy from here, capped at the upgrade's max. */
export function affordableLevels(def: ForgeUpgrade, level: number, gold: number,
                                 limit = 100): number {
  let count = 0;
  let spent = 0;
  while (count < limit && level + count < def.maxLevel) {
    const next = upgradeCost(def, level + count);
    if (spent + next > gold) break;
    spent += next;
    count++;
  }
  return count;
}

// --------------------------------------------------------------------------
// item enhancement
// --------------------------------------------------------------------------
/** Highest `+N` an item can reach. */
export const MAX_PLUS = 15;
/** Each level adds this much of the item's own stats back on top. */
export const PLUS_STEP = 0.05;

/** Multiplier an item's stats carry at a given enhancement level. */
export function plusMultiplier(plus: number): number {
  return 1 + Math.max(0, Math.min(MAX_PLUS, plus)) * PLUS_STEP;
}

/** Gold to take an item from `plus` to `plus + 1`. */
export function enhanceGold(ilvl: number, plus: number): number {
  return Math.ceil(Math.pow(powerCurve(ilvl), 0.7) * 14 * Math.pow(1.5, plus));
}

/** Iron dust to take an item from `plus` to `plus + 1`. */
export function enhanceDust(plus: number): number {
  return 2 + plus * 2;
}

// --------------------------------------------------------------------------
// salvage and reforge
// --------------------------------------------------------------------------
/** Iron dust and aether essence an item breaks down into. */
export function salvageYield(ilvl: number, rarityIndex: number):
{ dust: number; essence: number } {
  const scale = Math.pow(powerCurve(ilvl), 0.35);
  return {
    dust: Math.max(1, Math.round(scale * (1 + rarityIndex * 0.8))),
    // Essence only comes off rare and better, which is what makes a rare drop
    // worth breaking rather than selling.
    essence: rarityIndex >= 2 ? Math.max(1, Math.round(scale * 0.35 * (rarityIndex - 1))) : 0,
  };
}

/** Essence to re-roll every affix on an item. */
export function reforgeCost(ilvl: number, rarityIndex: number): number {
  return Math.max(2, Math.round(Math.pow(powerCurve(ilvl), 0.32) * (2 + rarityIndex)));
}
