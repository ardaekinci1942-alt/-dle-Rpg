/**
 * Running the research queue.
 *
 * One node at a time, on the save's own clock. Everything here is a pure
 * function of `GameState` plus the current playtime, which is what lets the
 * offline path and the live tick share it: catching up eight hours is the same
 * call as advancing one frame.
 */

import {
  RESEARCH_BY_ID, type ResearchNode, researchGold, researchSeconds, skipCost,
} from '../data/research';
import { type Stats, emptyStats } from '../data/stats';
import type { GameState } from './state';

export interface ResearchProgress {
  node: ResearchNode;
  /** 0..1 through the current level. */
  fraction: number;
  remainingMs: number;
  gems: number;
}

export function researchLevel(state: GameState, id: string): number {
  return state.research.levels[id] ?? 0;
}

/** True when every prerequisite has at least one level. */
export function researchUnlocked(state: GameState, node: ResearchNode): boolean {
  return node.requires.every((id) => researchLevel(state, id) > 0);
}

export type StartResult =
  | { ok: true }
  | { ok: false; reason: 'busy' | 'maxed' | 'locked' | 'gold' };

export function startResearch(state: GameState, id: string): StartResult {
  const node = RESEARCH_BY_ID[id];
  if (!node) return { ok: false, reason: 'locked' };
  if (state.research.active) return { ok: false, reason: 'busy' };
  if (!researchUnlocked(state, node)) return { ok: false, reason: 'locked' };

  const level = researchLevel(state, id);
  if (level >= node.maxLevel) return { ok: false, reason: 'maxed' };

  const cost = researchGold(node, level);
  if (state.gold < cost) return { ok: false, reason: 'gold' };

  state.gold -= cost;
  state.lifetime.goldSpent += cost;
  state.research.active = {
    id,
    startedAt: state.playtimeMs,
    endsAt: state.playtimeMs + researchSeconds(node, level) * 1000,
  };
  return { ok: true };
}

/** What the queue is doing right now, or null when nothing is running. */
export function activeResearch(state: GameState): ResearchProgress | null {
  const active = state.research.active;
  if (!active) return null;
  const node = RESEARCH_BY_ID[active.id];
  if (!node) return null;

  const total = Math.max(1, active.endsAt - active.startedAt);
  const done = state.playtimeMs - active.startedAt;
  const remainingMs = Math.max(0, active.endsAt - state.playtimeMs);
  return {
    node,
    fraction: Math.max(0, Math.min(1, done / total)),
    remainingMs,
    gems: skipCost(remainingMs),
  };
}

/**
 * Banks the running node if its time is up.
 *
 * Called from the tick and from offline catch-up, and safe either way: it only
 * ever compares two numbers on the save, so replaying it does nothing.
 */
export function settleResearch(state: GameState): ResearchNode | null {
  const active = state.research.active;
  if (!active || state.playtimeMs < active.endsAt) return null;

  const node = RESEARCH_BY_ID[active.id];
  state.research.active = null;
  if (!node) return null;

  state.research.levels[node.id] = Math.min(node.maxLevel, researchLevel(state, node.id) + 1);
  return node;
}

/** Pays gems to finish the running node immediately. */
export function skipResearch(state: GameState): boolean {
  const progress = activeResearch(state);
  if (!progress || state.gems < progress.gems) return false;
  state.gems -= progress.gems;
  state.research.active = { ...state.research.active!, endsAt: state.playtimeMs };
  settleResearch(state);
  return true;
}

/** Everything research has granted so far, as a stat block. */
export function researchStats(state: GameState): Stats {
  const out = emptyStats();
  for (const [id, level] of Object.entries(state.research.levels)) {
    const node = RESEARCH_BY_ID[id];
    if (!node || level <= 0) continue;
    out[node.stat] += node.perLevel * Math.min(level, node.maxLevel);
  }
  return out;
}

/**
 * A branch's total, as the percentage the tech screen prints on its card.
 *
 * The sum of what the branch has actually granted, not a progress bar: two
 * branches that are both "half done" are not worth the same, and the number a
 * player compares them by should be the one that hits their character.
 */
export function branchTotal(state: GameState, branch: string): number {
  let total = 0;
  for (const [id, level] of Object.entries(state.research.levels)) {
    const node = RESEARCH_BY_ID[id];
    if (node?.branch === branch) total += node.perLevel * Math.min(level, node.maxLevel);
  }
  return total;
}
