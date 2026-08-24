/**
 * Running a dungeon.
 *
 * The outcome is computed, not rolled. A run asks one question - can this
 * build kill the guardian before the guardian kills it, inside the time limit
 * - and answers it with the same armour curve and the same attack interval the
 * live fight uses. Two consequences, both deliberate: a player who fails can
 * be told exactly what they were short of, and a daily reward cannot be
 * farmed by re-rolling until the dice agree.
 */

import { DUNGEONS, DUNGEON_BY_ID, type DungeonDef, type DungeonReward, dungeonDay, dungeonLevel } from '../data/dungeons';
import { powerCurve } from '../data/zones';
import { mitigate } from './combat';
import { type Derived, deriveStats } from './character';
import type { GameState } from './state';

export interface DungeonForecast {
  def: DungeonDef;
  level: number;
  /** Seconds to kill the guardian. Infinity when the hero cannot hurt it. */
  timeToKill: number;
  /** Seconds the hero survives. Infinity when the guardian cannot hurt them. */
  survival: number;
  clears: boolean;
  /** Damage per second, for the read-out. */
  dps: number;
  guardianHp: number;
}

/** What a dungeon pays on a clear, before it is banked. */
export interface DungeonPayout {
  reward: DungeonReward;
  amount: number;
  gold: number;
}

export type RunResult =
  | { ok: true; payout: DungeonPayout; forecast: DungeonForecast }
  | { ok: false; reason: 'locked' | 'keys' | 'lost'; forecast: DungeonForecast };

/**
 * Hands out today's keys if the day has rolled over.
 *
 * Idempotent and cheap: called on load, on catch-up and on every visit to the
 * screen, and does nothing at all until the reset hour has passed.
 */
export function refreshKeys(state: GameState, now = Date.now()): boolean {
  const today = dungeonDay(now);
  if (state.dungeons.day === today) return false;
  state.dungeons.day = today;
  for (const def of DUNGEONS) state.dungeons.keys[def.id] = def.keys;
  return true;
}

export function keysLeft(state: GameState, id: string): number {
  return state.dungeons.keys[id] ?? 0;
}

export function dungeonUnlocked(state: GameState, def: DungeonDef): boolean {
  return state.hero.level >= def.levelReq;
}

/** Resolves the fight on paper, without touching the save. */
export function forecast(state: GameState, def: DungeonDef, derived?: Derived): DungeonForecast {
  const d = derived ?? deriveStats(state, state.buffs, state.playtimeMs);
  const level = dungeonLevel(def, state.hero.level);
  const curve = powerCurve(level);

  const guardianHp = def.hp * curve;
  const guardianAttack = def.attack * curve;
  const guardianArmor = def.armor * curve;

  // The hero's side: an average swing after armour, plus crit, plus the
  // second swing double strike buys, over the interval between swings.
  const swing = mitigate(d.attack, guardianArmor, level, d.armorPen);
  const perSwing = swing * (1 + d.critChance * (d.critDamage - 1)) * (1 + d.doubleStrike);
  const dps = perSwing / d.attackInterval * (1 + d.bossDamage);

  // The guardian's side, against the hero's armour and reduction.
  const incoming = mitigate(guardianAttack, d.armor, state.hero.level, 0)
    * (1 - d.damageReduction) * (1 - d.dodge) * (1 - d.blockChance * 0.55);
  const dtps = Math.max(0.0001, incoming * def.speed - d.hpRegen);

  const timeToKill = dps > 0 ? guardianHp / dps : Infinity;
  const survival = dtps > 0 ? d.maxHp / dtps : Infinity;

  return {
    def, level, dps, guardianHp,
    timeToKill,
    survival,
    clears: timeToKill <= def.timeLimit && timeToKill < survival,
  };
}

/**
 * Spends a key and banks the reward.
 *
 * The key is only consumed on a clear, exactly as the screen promises: a
 * failed attempt costs nothing but tells you how far off you were.
 */
export function runDungeon(state: GameState, id: string, derived?: Derived): RunResult {
  const def = DUNGEON_BY_ID[id];
  const shot = forecast(state, def ?? DUNGEONS[0], derived);
  if (!def) return { ok: false, reason: 'locked', forecast: shot };
  if (!dungeonUnlocked(state, def)) return { ok: false, reason: 'locked', forecast: shot };
  if (keysLeft(state, id) <= 0) return { ok: false, reason: 'keys', forecast: shot };
  if (!shot.clears) return { ok: false, reason: 'lost', forecast: shot };

  const d = derived ?? deriveStats(state, state.buffs, state.playtimeMs);
  const payout = payoutFor(def, shot.level, d.raw.dungeonYield ?? 0);

  state.dungeons.keys[id] = keysLeft(state, id) - 1;
  state.dungeons.clears[id] = (state.dungeons.clears[id] ?? 0) + 1;

  state.gold += payout.gold;
  state.lifetime.totalGold += payout.gold;
  if (payout.reward === 'dust') state.materials.dust += payout.amount;
  else if (payout.reward === 'essence') state.materials.essence += payout.amount;
  else if (payout.reward === 'eggs') state.eggs += payout.amount;
  else state.gems += payout.amount;

  return { ok: true, payout, forecast: shot };
}

/**
 * What a clear is worth.
 *
 * The material payout rides the power curve so a level-90 dungeon is worth
 * running; the gold does too, because gold is measured against a smithy ladder
 * that is also on the curve.
 */
export function payoutFor(def: DungeonDef, level: number, yieldBonus = 0): DungeonPayout {
  const curve = powerCurve(level);
  const scale = 1 + Math.max(0, yieldBonus);
  // Eggs and gems are counted in single digits and are spent on things that
  // do not scale - one summon is one summon at every level - so they take a
  // bounded slope instead of the curve. Put them on the curve and the endgame
  // hands out thousands, and the hatchery stops meaning anything.
  const material = def.reward === 'dust' || def.reward === 'essence';
  const growth = material ? curve : 1 + Math.min(6, level / 45);
  const amount = Math.max(1, Math.round(def.payout * growth * scale));
  return { reward: def.reward, amount, gold: Math.round(def.payout * curve * 3 * scale) };
}
