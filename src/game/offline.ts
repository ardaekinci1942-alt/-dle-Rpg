/**
 * Offline progress.
 *
 * Simulating eight hours tick-by-tick would mean 288,000 iterations at app
 * start, which is not something a phone should do on a cold launch. Instead we
 * run a short *real* window through the actual combat loop to measure what the
 * character is currently capable of, then extrapolate the remainder from those
 * measured rates.
 *
 * That keeps offline rewards honest - they come from the same code that
 * governs live play, including deaths, traits and skill cooldowns - while
 * costing a fixed few hundred ticks regardless of how long the player was
 * away. The extrapolated portion is explicitly an estimate, and the summary
 * screen says so.
 */

import { Rng } from '../core/rng';
import { type Item, itemScore } from '../data/items';
import { ZONE_BY_ID, ZONES, lootLevel } from '../data/zones';
import { type CombatEvent, Simulation, TICK_MS } from './combat';
import { rollItem } from './loot';
import type { GameState } from './state';
import { INVENTORY_CAP, makeUidFactory } from './state';

/** Longest stretch that earns anything. */
export const OFFLINE_CAP_MS = 12 * 60 * 60 * 1000;
/** Below this, treat the gap as "the app was backgrounded" and skip the modal. */
export const OFFLINE_MIN_MS = 60 * 1000;
/** Length of the measured window, in ms of simulated time. */
const SAMPLE_MS = 90 * 1000;
/** Rewards earned while away are worth this much of live play. */
export const OFFLINE_EFFICIENCY = 0.7;
/** Ceiling on how many real items the extrapolated stretch may mint. */
const MAX_EXTRAPOLATED_ITEMS = 25;

export interface OfflineReport {
  /** Wall-clock time away, before the cap. */
  elapsedMs: number;
  /** Time actually credited. */
  creditedMs: number;
  cappedOut: boolean;
  kills: number;
  bossKills: number;
  gold: number;
  xp: number;
  shards: number;
  levelsGained: number;
  stagesGained: number;
  items: Item[];
  /** Best drop of the stretch, surfaced first in the summary. */
  bestItem: Item | null;
  deaths: number;
}

function emptyReport(elapsedMs: number): OfflineReport {
  return {
    elapsedMs, creditedMs: 0, cappedOut: false, kills: 0, bossKills: 0,
    gold: 0, xp: 0, shards: 0, levelsGained: 0, stagesGained: 0,
    items: [], bestItem: null, deaths: 0,
  };
}

/**
 * Runs catch-up against `state`, mutating it, and returns what was earned.
 * Returns null when the gap is too short to be worth showing.
 */
export function applyOffline(state: GameState, now = Date.now()): OfflineReport | null {
  const elapsed = Math.max(0, now - state.lastSeen);
  if (elapsed < OFFLINE_MIN_MS) {
    state.lastSeen = now;
    return null;
  }

  const credited = Math.min(elapsed, OFFLINE_CAP_MS);
  const report = emptyReport(elapsed);
  report.creditedMs = credited;
  report.cappedOut = elapsed > OFFLINE_CAP_MS;

  const before = {
    gold: state.gold, shards: state.shards, level: state.hero.level,
    stage: state.progress.stage, deaths: state.lifetime.deaths,
    xp: state.lifetime.totalXp, kills: state.progress.totalKills,
    bossKills: state.progress.bossKills,
  };

  // -- measured window ---------------------------------------------------
  const rng = new Rng(state.rngState);
  const sim = new Simulation(state, rng);
  const sampleMs = Math.min(credited, SAMPLE_MS);
  const sampleTicks = Math.max(1, Math.floor(sampleMs / TICK_MS));

  const events: CombatEvent[] = [];
  for (let i = 0; i < sampleTicks; i++) sim.tick(events);
  sim.persistRng();

  const sampleKills = state.progress.totalKills - before.kills;
  const sampleGold = state.gold - before.gold;
  const sampleXp = state.lifetime.totalXp - before.xp;
  const sampleShards = state.shards - before.shards;
  const sampleItems = events.filter((e): e is Extract<CombatEvent, { t: 'loot' }> => e.t === 'loot');

  // -- extrapolation -----------------------------------------------------
  const remainingMs = Math.max(0, credited - sampleMs);
  if (remainingMs > 0 && sampleMs > 0) {
    const factor = (remainingMs / sampleMs) * OFFLINE_EFFICIENCY;

    const extraGold = Math.floor(sampleGold * factor);
    const extraXp = Math.floor(sampleXp * factor);
    const extraShards = Math.floor(sampleShards * factor);
    const extraKills = Math.floor(sampleKills * factor);

    state.gold += extraGold;
    state.shards += extraShards;
    state.lifetime.totalGold += extraGold;
    state.progress.totalKills += extraKills;
    sim.grantXp(extraXp, events);

    // Mint real items for the extrapolated stretch, bounded so a very long
    // absence cannot flood the bag with hundreds of rolls.
    const extraItemCount = Math.min(
      MAX_EXTRAPOLATED_ITEMS,
      Math.floor(sampleItems.length * factor),
    );
    const zone = ZONE_BY_ID[state.progress.zone] ?? ZONES[0];
    const ilvl = lootLevel(zone, state.progress.stage);
    const ctx = { rng, nextUid: makeUidFactory(state) };
    for (let i = 0; i < extraItemCount; i++) {
      if (state.inventory.length >= INVENTORY_CAP) break;
      sim.acquire(rollItem(ctx, { ilvl, magicFind: sim.derived.magicFind }), events);
    }
    sim.persistRng();
  }

  // -- tally -------------------------------------------------------------
  report.kills = state.progress.totalKills - before.kills;
  report.bossKills = state.progress.bossKills - before.bossKills;
  report.gold = state.gold - before.gold;
  report.xp = state.lifetime.totalXp - before.xp;
  report.shards = state.shards - before.shards;
  report.levelsGained = state.hero.level - before.level;
  report.stagesGained = Math.max(0, state.progress.stage - before.stage);
  report.deaths = state.lifetime.deaths - before.deaths;

  report.items = events
    .filter((e): e is Extract<CombatEvent, { t: 'loot' }> => e.t === 'loot' && !e.autoSold)
    .map((e) => e.item);
  report.bestItem = report.items.reduce<Item | null>(
    (best, item) => (!best || itemScore(item) > itemScore(best) ? item : best),
    null,
  );

  state.lastSeen = now;
  return report;
}
