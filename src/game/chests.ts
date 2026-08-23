/**
 * Supply caches.
 *
 * The one thing in the game that waits for the player. Everything else here
 * ticks whether anybody is watching - gold rises, levels arrive, the bar
 * fills - and a number that goes up on its own is not a reason to open an
 * app. A cache is: it appears in the scene, it sits there, and it pays out
 * only when somebody reaches for it.
 *
 * Two rules make it work rather than merely exist.
 *
 * Counted, never incremented. How many caches are waiting is *derived* from
 * `playtimeMs` against how many have been claimed, exactly the way quest
 * progress is derived from the counters the simulation already keeps. A
 * handler that added one every so often would award nothing across an offline
 * gap, where no handler runs at all - and offline is precisely when a player
 * most wants to come back to something.
 *
 * Capped. Three waiting and the timer stops mattering, which is deliberate:
 * the cap is what turns "leave it running forever" into "look in every so
 * often", and looking in every so often is the loop.
 */

import type { Rng } from '../core/rng';
import { itemScore } from '../data/items';
import { powerCurve, zoneById } from '../data/zones';
import { rollItem } from './loot';
import type { GameState } from './state';
import { INVENTORY_CAP } from './state';

/** Playtime between caches. */
export const CHEST_MS = 3 * 60 * 1000;
/** How many can be waiting at once. */
export const CHEST_CAP = 3;

/** Caches earned over the whole run, claimed or not. */
export function chestsEarned(playtimeMs: number): number {
  return Math.floor(Math.max(0, playtimeMs) / CHEST_MS);
}

/** How many are standing in the scene right now. */
export function chestsWaiting(state: GameState): number {
  const earned = chestsEarned(state.playtimeMs) - (state.chestsClaimed ?? 0);
  return Math.max(0, Math.min(CHEST_CAP, earned));
}

/** Fraction of the way to the next cache, for the ring around the icon. */
export function chestProgress(state: GameState): number {
  if (chestsWaiting(state) >= CHEST_CAP) return 1;
  return (Math.max(0, state.playtimeMs) % CHEST_MS) / CHEST_MS;
}

/** Playtime left before the next one, in milliseconds. */
export function chestEta(state: GameState): number {
  if (chestsWaiting(state) >= CHEST_CAP) return 0;
  return CHEST_MS - (Math.max(0, state.playtimeMs) % CHEST_MS);
}

export interface ChestReward {
  gold: number;
  shards: number;
  item: ReturnType<typeof rollItem> | null;
}

/**
 * Opens one cache.
 *
 * Paid on the curve at the hero's own level rather than on a flat table, so a
 * cache is worth opening at level four hundred for the same reason it was at
 * level four. The item rolls one rarity floor above a trash drop: the point of
 * walking over to it is that it is better than what was already falling out of
 * the enemies on the way.
 */
export function openChest(state: GameState, rng: Rng, nextUid: () => string): ChestReward | null {
  if (chestsWaiting(state) <= 0) return null;
  state.chestsClaimed = (state.chestsClaimed ?? 0) + 1;

  const zone = zoneById(state.progress.zone);
  const level = Math.max(1, state.hero.level);
  const curve = powerCurve(level);
  const gold = Math.round(curve * 26 * (zone?.reward ?? 1));
  const shards = 1 + Math.floor(level / 25);

  let item = null;
  if (state.inventory.length < INVENTORY_CAP) {
    item = rollItem({ rng, nextUid }, { ilvl: level, magicFind: 0.6, rarity: undefined });
    state.inventory.push(item);
    state.lifetime.itemsFound += 1;
    const score = itemScore(item);
    if (score > state.lifetime.bestItemScore) {
      state.lifetime.bestItemScore = score;
      state.lifetime.bestItemUid = item.uid;
    }
  }

  state.gold += gold;
  state.shards += shards;
  state.lifetime.totalGold += gold;
  return { gold, shards, item };
}
