/**
 * The merchant.
 *
 * Stock is a function of (seed, refresh index, player progress), so it is
 * stable across reloads: closing the app to dodge a bad roll does not reroll
 * it. Rerolling costs gold, and the cost climbs, so the shop stays a gold sink
 * rather than a slot machine.
 */

import { Rng, hashString } from '../core/rng';
import {
  BASE_BY_ID, ITEM_BASES, type Item, type Rarity, RARITY, buyValue, sellValue,
} from '../data/items';
import { ZONE_BY_ID, ZONES, lootLevel } from '../data/zones';
import { rollItem } from './loot';
import type { GameState, ShopEntry } from './state';
import { makeUidFactory } from './state';

/** Real-world ms between free stock refreshes. */
export const SHOP_REFRESH_MS = 15 * 60 * 1000;
export const SHOP_SLOTS = 6;

export const POTION_PRICES = {
  health: 60,
  mana: 90,
  elixir: 400,
} as const;

export type PotionKind = keyof typeof POTION_PRICES;

/** What a health potion restores, as a fraction of max hp. */
export const POTION_HEAL_PCT = 0.45;
/** How long an elixir's bonus lasts, and what it grants. */
export const ELIXIR_DURATION_MS = 10 * 60 * 1000;
export const ELIXIR_STATS = { goldFind: 0.5, magicFind: 0.35, xpGain: 0.5 } as const;

/** Gold cost of the next paid reroll. */
export function rerollCost(state: GameState): number {
  const level = Math.max(1, state.hero.level);
  return Math.round(50 * Math.pow(1.55, state.shop.rerolls) * (1 + level * 0.35));
}

/** Item level the shop stocks: a little above what the player is farming. */
export function shopItemLevel(state: GameState): number {
  const zone = ZONE_BY_ID[state.progress.zone] ?? ZONES[0];
  return Math.max(1, Math.round(lootLevel(zone, state.progress.stage) * 1.08 + 1));
}

/**
 * Builds the stock for a given refresh.
 *
 * Uses its own RNG stream keyed on the save seed and the refresh index rather
 * than the combat stream, so browsing the shop never perturbs combat rolls.
 */
export function rollStock(state: GameState, refreshIndex: number): ShopEntry[] {
  const rng = new Rng(hashString(`${state.seed}:shop:${refreshIndex}`));
  const ctx = { rng, nextUid: makeUidFactory(state) };
  const ilvl = shopItemLevel(state);

  // Draw bases without replacement. Sampling independently makes duplicates
  // common at six slots out of sixteen bases, and a shelf holding three
  // identical gauntlets reads as a bug rather than as a random roll.
  const bases = rng.shuffle(ITEM_BASES.map((b) => b.id));

  const entries: ShopEntry[] = [];
  for (let i = 0; i < SHOP_SLOTS; i++) {
    // The shop guarantees a floor of uncommon and one rare-or-better slot, so
    // it always reads as an upgrade path rather than vendor trash.
    const floor: Rarity = i === 0 ? 'rare' : 'uncommon';
    const rarity = rollShopRarity(rng, floor, state.hero.level);
    const item = rollItem(ctx, { ilvl, rarity, base: bases[i % bases.length] });
    entries.push({ item, price: buyValue(item), sold: false });
  }
  return entries;
}

function rollShopRarity(rng: Rng, floor: Rarity, level: number): Rarity {
  const order: Rarity[] = ['common', 'uncommon', 'rare', 'epic', 'legendary', 'mythic'];
  const start = order.indexOf(floor);
  // Higher-level players see better stock even without magic find, which keeps
  // the shop relevant deep into a run.
  const bias = 1 + level * 0.012;
  const entries = order
    .slice(start)
    .map((r, i) => [r, RARITY[r].weight * Math.pow(bias, i * 2)] as [Rarity, number]);
  return rng.weighted(entries);
}

/** True when the free refresh is due. */
export function shopNeedsRefresh(state: GameState, now: number): boolean {
  return state.shop.stock.length === 0 || now >= state.shop.refreshAt;
}

/** Rolls fresh stock and resets the paid-reroll counter. */
export function refreshShop(state: GameState, now: number): void {
  const index = Math.floor(now / SHOP_REFRESH_MS);
  state.shop.stock = rollStock(state, index);
  state.shop.refreshAt = (index + 1) * SHOP_REFRESH_MS;
  state.shop.rerolls = 0;
}

export type ShopResult = { ok: true } | { ok: false; reason: 'gold' | 'sold' | 'missing' | 'full' };

/** Paid reroll: new stock now, at a rising price. */
export function rerollShop(state: GameState): ShopResult {
  const cost = rerollCost(state);
  if (state.gold < cost) return { ok: false, reason: 'gold' };
  state.gold -= cost;
  state.shop.rerolls++;
  // Salt with the reroll count so a paid reroll cannot land on the same stock.
  state.shop.stock = rollStock(state, Math.floor(Date.now() / SHOP_REFRESH_MS) * 1000 + state.shop.rerolls);
  return { ok: true };
}

export function buyItem(state: GameState, uid: string, inventoryCap: number): ShopResult {
  const entry = state.shop.stock.find((e) => e.item.uid === uid);
  if (!entry) return { ok: false, reason: 'missing' };
  if (entry.sold) return { ok: false, reason: 'sold' };
  if (state.gold < entry.price) return { ok: false, reason: 'gold' };
  if (state.inventory.length >= inventoryCap) return { ok: false, reason: 'full' };

  state.gold -= entry.price;
  entry.sold = true;
  state.inventory.push(entry.item);
  return { ok: true };
}

export function buyPotion(state: GameState, kind: PotionKind, count = 1): ShopResult {
  const cost = POTION_PRICES[kind] * count;
  if (state.gold < cost) return { ok: false, reason: 'gold' };
  state.gold -= cost;
  state.shop.potions[kind] += count;
  return { ok: true };
}

export function sellInventoryItem(state: GameState, uid: string): number {
  const index = state.inventory.findIndex((i) => i.uid === uid);
  if (index < 0) return 0;
  const [item] = state.inventory.splice(index, 1);
  const gold = sellValue(item);
  state.gold += gold;
  state.lifetime.itemsSold++;
  return gold;
}

/** Bulk-sells everything at or below `maxRarity` that is not locked. */
export function sellBelow(state: GameState, maxRarity: Rarity): { count: number; gold: number } {
  const order: Rarity[] = ['common', 'uncommon', 'rare', 'epic', 'legendary', 'mythic'];
  const limit = order.indexOf(maxRarity);
  let gold = 0;
  let count = 0;

  state.inventory = state.inventory.filter((item) => {
    if (item.locked || order.indexOf(item.rarity) > limit) return true;
    gold += sellValue(item);
    count++;
    return false;
  });

  state.gold += gold;
  state.lifetime.itemsSold += count;
  return { count, gold };
}

/**
 * Aether-shard purchase: a sealed cache that always contains one epic or
 * better. This is the shard sink and the only guaranteed source of high tiers
 * outside boss kills.
 */
export const CACHE_COST = 12;

export function buyCache(state: GameState): { ok: false; reason: 'shards' | 'full' } | { ok: true; item: Item } {
  if (state.shards < CACHE_COST) return { ok: false, reason: 'shards' };
  if (state.inventory.length >= 200) return { ok: false, reason: 'full' };

  state.shards -= CACHE_COST;
  const rng = new Rng(hashString(`${state.seed}:cache:${state.lifetime.itemsFound}:${state.shards}`));
  const ctx = { rng, nextUid: makeUidFactory(state) };
  const rarity = rng.weighted<Rarity>([['epic', 70], ['legendary', 26], ['mythic', 4]]);
  const item = rollItem(ctx, { ilvl: shopItemLevel(state), rarity });
  state.inventory.push(item);
  state.lifetime.itemsFound++;
  return { ok: true, item };
}

/** Base id -> icon name, for shop rows. */
export function iconFor(item: Item): string {
  return BASE_BY_ID[item.base]?.icon ?? 'lootbox';
}
