/**
 * Hatching, levelling and equipping companions.
 *
 * Summons come out of the save's seeded `Rng` like every other roll in the
 * game, so a run is reproducible and offline catch-up cannot disagree with
 * what happened live.
 */

import { RARITIES, type Rarity } from '../data/items';
import {
  MAX_PET_LEVEL, PETS, PET_BY_ID, PET_SLOTS, type PetDef, hatcheryGoal, summonWeights,
} from '../data/pets';
import { type Stats, emptyStats } from '../data/stats';
import { powerCurve } from '../data/zones';
import type { Rng } from '../core/rng';
import { STAT_META } from '../data/stats';
import type { GameState } from './state';

export interface SummonResult {
  def: PetDef;
  /** True the first time this companion is hatched. */
  isNew: boolean;
  /** Level after the duplicate was fed in, when it was not new. */
  level: number;
  /** Hatchery levels gained by this summon. */
  hatcheryUp: number;
}

/** Duplicates a companion needs to gain its next level. */
export function shardsToLevel(level: number): number {
  return 2 + Math.floor(level * 0.8);
}

export function petLevel(state: GameState, id: string): number {
  return state.pets.owned[id]?.level ?? 0;
}

/**
 * Hatches one egg.
 *
 * Rarity is drawn from the hatchery's weight table, then a companion of that
 * rarity is picked - two rolls rather than one flat table, because the odds
 * screen promises a rarity and has to be telling the truth.
 */
export function summonPet(state: GameState, rng: Rng): SummonResult | null {
  if (state.eggs < 1) return null;
  state.eggs--;

  const weights = summonWeights(state.pets.summonLevel);
  const total = RARITIES.reduce((sum, r) => sum + weights[r], 0);
  let roll = rng.float() * total;
  let rarity: Rarity = 'common';
  for (const r of RARITIES) {
    roll -= weights[r];
    if (roll <= 0) { rarity = r; break; }
  }

  const pool = PETS.filter((p) => p.rarity === rarity);
  const def = pool.length ? rng.pick(pool) : rng.pick(PETS);

  const owned = state.pets.owned[def.id];
  let isNew = false;
  if (!owned) {
    state.pets.owned[def.id] = { level: 1, shards: 0 };
    isNew = true;
    // A companion nobody is using helps nobody; the first three fill the bench.
    const free = state.pets.equipped.indexOf(null);
    if (free >= 0) state.pets.equipped[free] = def.id;
  } else {
    owned.shards++;
    while (owned.level < MAX_PET_LEVEL && owned.shards >= shardsToLevel(owned.level)) {
      owned.shards -= shardsToLevel(owned.level);
      owned.level++;
    }
  }

  // The hatchery itself levels on every summon, hit or miss, which is what
  // keeps a run of commons from feeling like nothing happened.
  let hatcheryUp = 0;
  state.pets.summonProgress++;
  while (state.pets.summonProgress >= hatcheryGoal(state.pets.summonLevel)) {
    state.pets.summonProgress -= hatcheryGoal(state.pets.summonLevel);
    state.pets.summonLevel++;
    hatcheryUp++;
  }

  return { def, isNew, level: state.pets.owned[def.id].level, hatcheryUp };
}

/** Puts a pet in a slot, taking it out of whatever slot already had it. */
export function equipPet(state: GameState, id: string, slot: number): boolean {
  if (!PET_BY_ID[id] || !state.pets.owned[id]) return false;
  if (slot < 0 || slot >= PET_SLOTS) return false;
  const existing = state.pets.equipped.indexOf(id);
  if (existing >= 0) state.pets.equipped[existing] = null;
  state.pets.equipped[slot] = id;
  return true;
}

export function unequipPet(state: GameState, slot: number): void {
  if (slot >= 0 && slot < PET_SLOTS) state.pets.equipped[slot] = null;
}

/**
 * What the bench is granting.
 *
 * `petPower` from research multiplies the whole block. Flat stats are put on
 * the power curve at the hero's level - a companion has to keep up with the
 * character or it is a decoration by zone three - while percentages scale with
 * the pet's level alone, the same split gear obeys.
 */
export function petStats(state: GameState, petPower = 0): Stats {
  const out = emptyStats();
  const curve = powerCurve(state.hero.level);
  const boost = 1 + Math.max(0, petPower);

  for (const id of state.pets.equipped) {
    if (!id) continue;
    const def = PET_BY_ID[id];
    const level = petLevel(state, id);
    if (!def || level <= 0) continue;
    for (const [key, value] of Object.entries(def.perLevel)) {
      const stat = key as keyof Stats;
      const scale = STAT_META[stat].format === 'percent' ? 1 : curve;
      out[stat] += (value as number) * level * scale * boost;
    }
  }
  return out;
}

/** Companions owned, for the collection counter on the screen. */
export function petsOwned(state: GameState): number {
  return Object.keys(state.pets.owned).length;
}
