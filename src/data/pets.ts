/**
 * Companions.
 *
 * Pets are the game's collection track: you do not buy the one you want, you
 * hatch eggs and level up whatever comes out. Three ride along at a time, and
 * what they grant is chosen so that the roster is a set of *choices* - a pet
 * that pays gold and a pet that adds crit are not comparable, which is the
 * point of having a bench at all.
 *
 * Every pet wears a creature the player has already fought. Taming what has
 * been killing you is the oldest reward in the genre, and it means the roster
 * costs no new art.
 */

import type { Rarity } from './items';
import type { StatKey } from './stats';

export const PET_SLOTS = 3;
/** Levels a single companion can reach by feeding it duplicates. */
export const MAX_PET_LEVEL = 30;

export interface PetDef {
  id: string;
  label: string;
  /** The creature sprite this companion is drawn with. */
  sprite: string;
  rarity: Rarity;
  /**
   * What one level of this pet grants. Flat entries ride the power curve at
   * read time; percentages are multiplied by level directly, the same split
   * every other source in the game obeys.
   */
  perLevel: Partial<Record<StatKey, number>>;
}

export const PETS: PetDef[] = [
  // common - one plain stat each, so an early bench is still a decision
  { id: 'slimeling', label: 'pet.slimeling', sprite: 'green_slime', rarity: 'common',
    perLevel: { maxHp: 14, vitality: 0.8 } },
  { id: 'field_rat', label: 'pet.fieldRat', sprite: 'meadow_rat', rarity: 'common',
    perLevel: { attack: 2.2, agility: 0.7 } },

  // uncommon
  { id: 'thorn_pixie', label: 'pet.thornPixie', sprite: 'thorn_sprite', rarity: 'uncommon',
    perLevel: { spellPower: 3.0, intellect: 0.9 } },
  { id: 'cave_bat', label: 'pet.caveBat', sprite: 'crypt_bat', rarity: 'uncommon',
    perLevel: { attackSpeed: 0.004, agility: 1.0 } },

  // rare
  { id: 'pup_wolf', label: 'pet.pupWolf', sprite: 'dire_wolf', rarity: 'rare',
    perLevel: { attack: 3.4, critChance: 0.0022 } },
  { id: 'ember_imp', label: 'pet.emberImp', sprite: 'ember_imp', rarity: 'rare',
    perLevel: { fireDamage: 2.8, spellPower: 2.0 } },

  // epic
  { id: 'frost_cub', label: 'pet.frostCub', sprite: 'frost_wolf', rarity: 'epic',
    perLevel: { coldDamage: 3.0, armor: 3.2 } },
  { id: 'rune_wisp', label: 'pet.runeWisp', sprite: 'rune_wisp', rarity: 'epic',
    perLevel: { skillPower: 0.006, cooldownReduction: 0.003 } },

  // legendary
  { id: 'salamander', label: 'pet.salamander', sprite: 'salamander', rarity: 'legendary',
    perLevel: { fireDamage: 4.2, attackPct: 0.005 } },
  { id: 'sentry_mote', label: 'pet.sentryMote', sprite: 'arcane_sentry', rarity: 'legendary',
    perLevel: { armorPct: 0.007, damageReduction: 0.0018 } },

  // mythic - the two that change how a build plays rather than how big it is
  { id: 'chaos_hound', label: 'pet.chaosHound', sprite: 'chaos_hound', rarity: 'mythic',
    perLevel: { doubleStrike: 0.004, critDamage: 0.012 } },
  { id: 'star_eater', label: 'pet.starEater', sprite: 'star_devourer', rarity: 'mythic',
    perLevel: { goldFind: 0.010, magicFind: 0.008, xpGain: 0.008 } },
];

export const PET_BY_ID: Record<string, PetDef> = Object.fromEntries(PETS.map((p) => [p.id, p]));

/**
 * How the summon table shifts as the hatchery levels up.
 *
 * Weights, not percentages: the screen turns them into percentages so the
 * player sees exactly what they are buying, and the table stays readable here.
 * Common weight falls away while the top three climb, so a hatchery that has
 * been fed for a while genuinely stops handing out slimes.
 */
export const SUMMON_WEIGHTS: Record<Rarity, { base: number; perLevel: number }> = {
  common:    { base: 1000, perLevel: -14 },
  uncommon:  { base: 520,  perLevel: -4 },
  rare:      { base: 210,  perLevel: 3 },
  epic:      { base: 70,   perLevel: 3.2 },
  legendary: { base: 16,   perLevel: 1.5 },
  mythic:    { base: 2,    perLevel: 0.5 },
};

/** Summons needed to reach the next hatchery level. */
export function hatcheryGoal(level: number): number {
  return 8 + Math.floor(level * 1.5);
}

/** The live weight table at a hatchery level, floored so nothing goes negative. */
export function summonWeights(level: number): Record<Rarity, number> {
  const out = {} as Record<Rarity, number>;
  for (const [rarity, w] of Object.entries(SUMMON_WEIGHTS)) {
    out[rarity as Rarity] = Math.max(0, w.base + w.perLevel * level);
  }
  return out;
}

/** The same table as odds, which is what the player is actually shown. */
export function summonOdds(level: number): Record<Rarity, number> {
  const weights = summonWeights(level);
  const total = Object.values(weights).reduce((a, b) => a + b, 0) || 1;
  const out = {} as Record<Rarity, number>;
  for (const [rarity, w] of Object.entries(weights)) out[rarity as Rarity] = w / total;
  return out;
}
