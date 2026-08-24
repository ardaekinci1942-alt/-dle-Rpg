/**
 * Quest tracking.
 *
 * Progress is *derived* from the counters the simulation already keeps rather
 * than incremented by event handlers. That means a quest can never disagree
 * with what actually happened - including across an offline stretch, where no
 * per-kill handler runs at all - and there is no second source of truth to
 * drift out of sync with the save.
 */

import { Rng, hashString } from '../core/rng';
import { powerCurve } from '../data/zones';
import {
  QUEST_BY_ID, QUEST_SLOTS, QUEST_TEMPLATES, type QuestGoal, type QuestTemplate, questTarget,
} from '../data/quests';
import type { GameState } from './state';

export interface ActiveQuest {
  /** Template id. */
  id: string;
  tier: number;
  target: number;
  /** Counter value when the quest was offered, for cumulative goals. */
  start: number;
}

export interface QuestReward {
  gold: number;
  shards: number;
  dust: number;
  xp: number;
}

/** The raw counter a goal reads. */
function counter(state: GameState, goal: QuestGoal): number {
  switch (goal) {
    case 'kills': return state.progress.totalKills;
    case 'bosses': return state.progress.bossKills;
    case 'stage': return state.progress.stage;
    case 'rareFinds': return state.lifetime.rareFinds;
    case 'goldSpent': return state.lifetime.goldSpent;
    case 'salvaged': return state.lifetime.itemsSalvaged;
    case 'level': return state.hero.level;
    case 'enhance': {
      let best = 0;
      for (const item of Object.values(state.equipment)) {
        if (item) best = Math.max(best, item.plus ?? 0);
      }
      return best;
    }
  }
}

/**
 * Goals that measure a level reached rather than an amount accumulated.
 *
 * A stage or an enhancement can go *down* - a wipe drops a stage, a swapped
 * item drops the best `+N` - so these read the raw value against a target
 * rather than a delta, which would go negative and stick.
 */
const ABSOLUTE: QuestGoal[] = ['stage', 'enhance'];

export function questProgress(state: GameState, quest: ActiveQuest): number {
  const template = QUEST_BY_ID[quest.id];
  if (!template) return 0;
  const now = counter(state, template.goal);
  if (ABSOLUTE.includes(template.goal)) return Math.max(0, now);
  return Math.max(0, now - quest.start);
}

export function questComplete(state: GameState, quest: ActiveQuest): boolean {
  return questProgress(state, quest) >= quest.target;
}

export function questReward(state: GameState, quest: ActiveQuest): QuestReward {
  const template = QUEST_BY_ID[quest.id];
  if (!template) return { gold: 0, shards: 0, dust: 0, xp: 0 };

  // Rewards ride the same curve as everything else, so a quest earned at level
  // 90 is worth roughly what an hour there is worth, not what one was at 5.
  const budget = Math.pow(powerCurve(state.hero.level), 0.72) * 55 * (1 + quest.tier * 0.25);
  return {
    gold: Math.round(budget * template.gold),
    shards: Math.round(template.shards * (1 + quest.tier * 0.4)),
    dust: Math.round(budget * template.dust * 0.05),
    xp: Math.round(budget * 0.8),
  };
}

/** Rolls one quest the player does not already have. */
function rollQuest(state: GameState, taken: Set<string>, salt: number): ActiveQuest | null {
  const rng = new Rng(hashString(`${state.seed}:quest:${state.lifetime.questsDone}:${salt}`));
  const pool = QUEST_TEMPLATES.filter(
    (q) => !taken.has(q.id) && state.hero.level >= (q.minLevel ?? 1),
  );
  if (!pool.length) return null;

  const template = rng.weighted(pool.map((q) => [q, q.weight] as [QuestTemplate, number]));
  // Tier climbs with how many quests the player has already finished, so the
  // board keeps pace instead of asking for forty kills at level 200.
  const tier = Math.min(12, Math.floor(state.lifetime.questsDone / 4) + rng.int(0, 1));
  const target = questTarget(template, tier);

  const base = counter(state, template.goal);
  return {
    id: template.id,
    tier,
    target: ABSOLUTE.includes(template.goal) ? base + target : target,
    start: base,
  };
}

/** Tops the board back up to `QUEST_SLOTS`. Safe to call every tick. */
export function refillQuests(state: GameState): boolean {
  let changed = false;
  let guard = 0;
  while (state.quests.length < QUEST_SLOTS && guard++ < QUEST_SLOTS * 4) {
    const taken = new Set(state.quests.map((q) => q.id));
    const quest = rollQuest(state, taken, state.quests.length + guard);
    if (!quest) break;
    state.quests.push(quest);
    changed = true;
  }
  return changed;
}

export type ClaimResult =
  | { ok: true; reward: QuestReward }
  | { ok: false; reason: 'missing' | 'incomplete' };

/** Claims a finished quest, pays out, and rolls a replacement. */
export function claimQuest(state: GameState, index: number): ClaimResult {
  const quest = state.quests[index];
  if (!quest) return { ok: false, reason: 'missing' };
  if (!questComplete(state, quest)) return { ok: false, reason: 'incomplete' };

  const reward = questReward(state, quest);
  state.gold += reward.gold;
  state.shards += reward.shards;
  state.materials.dust += reward.dust;
  state.lifetime.totalGold += reward.gold;
  state.lifetime.questsDone++;

  state.quests.splice(index, 1);
  refillQuests(state);
  return { ok: true, reward };
}

/** How many quests are ready to hand in, for the tab badge. */
export function claimableCount(state: GameState): number {
  return state.quests.filter((q) => questComplete(state, q)).length;
}
