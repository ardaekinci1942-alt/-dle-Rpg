/**
 * Ascension: the prestige loop.
 *
 * A run ends by choice, not by failure. Giving one up converts how far it got
 * into aether, which buys permanent multipliers that make the next run reach
 * further. This is what keeps the game going once the authored zones are
 * cleared, and it is why the stage ladder is bounded rather than endless.
 */

import { ZONES, isRunComplete, zoneIndex } from '../data/zones';
import { ASCENSION_BONUSES } from './character';
import { type GameState, createState } from './state';

/** The zone a run must reach before ascension is offered. */
export const ASCEND_ZONE = ZONES[Math.max(0, ZONES.length - 3)];

export function canAscend(state: GameState): boolean {
  return zoneIndex(state.progress.highestZone) >= zoneIndex(ASCEND_ZONE.id);
}

/**
 * Aether the current run would pay out.
 *
 * Weighted toward depth rather than time: pushing two zones further is worth
 * far more than farming the same stage for another day, which is the
 * behaviour the loop should reward.
 */
export function ascensionReward(state: GameState): number {
  if (!canAscend(state)) return 0;
  const depth = zoneIndex(state.progress.highestZone) - zoneIndex(ASCEND_ZONE.id) + 1;
  const stages = state.progress.highestStage;
  const levels = state.hero.level;

  let points = Math.floor(Math.pow(depth, 1.6) * 3 + stages * 0.4 + levels * 0.12);
  if (isRunComplete(state.progress.highestZone, state.progress.highestStage)) points += 12;
  return Math.max(1, points);
}

/**
 * Ends the run.
 *
 * Level, gear, bag, gold and zone progress reset. Aether, its bonuses, the
 * ascension count, lifetime statistics and settings survive - those are the
 * player's history and their preferences, not the run's state.
 */
export function ascend(state: GameState): number {
  const reward = ascensionReward(state);
  if (reward <= 0) return 0;

  const fresh = createState(state.settings.lang, state.hero.name);

  fresh.seed = state.seed;
  fresh.rngState = state.rngState;
  fresh.itemCounter = state.itemCounter;
  fresh.createdAt = state.createdAt;
  fresh.lastSeen = Date.now();
  fresh.playtimeMs = state.playtimeMs;
  fresh.settings = { ...state.settings };
  fresh.lifetime = { ...state.lifetime };
  fresh.ascension = {
    count: state.ascension.count + 1,
    points: state.ascension.points + reward,
    bonuses: { ...state.ascension.bonuses },
  };

  Object.assign(state, fresh);
  return reward;
}

export type SpendResult = { ok: true } | { ok: false; reason: 'points' | 'unknown' };

export function spendAether(state: GameState, bonusId: string, points = 1): SpendResult {
  if (!ASCENSION_BONUSES[bonusId]) return { ok: false, reason: 'unknown' };
  if (state.ascension.points < points) return { ok: false, reason: 'points' };
  state.ascension.points -= points;
  state.ascension.bonuses[bonusId] = (state.ascension.bonuses[bonusId] ?? 0) + points;
  return { ok: true };
}
