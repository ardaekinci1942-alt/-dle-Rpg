/**
 * Talents: passive ranks and auto-cast active abilities.
 *
 * Everything the player spends talent points on lands in one list. Passives
 * fold into the aggregated `Stats` record; actives are driven by the combat
 * loop, which fires them the moment their cooldown is up - there is no manual
 * casting anywhere in the game, which is the point of the genre.
 */

import type { StatKey } from './stats';

export type TalentKind = 'passive' | 'active';

/** What an active ability does when it fires. */
export type ActiveEffect =
  | { type: 'strike'; damageMult: number }        // one big weapon hit
  | { type: 'cleave'; damageMult: number }        // weapon hit + bleed over time
  | { type: 'bolt'; spellMult: number }           // spell hit, ignores armour
  | { type: 'heal'; healPct: number }             // restore % of max hp
  | { type: 'buff'; stats: Partial<Record<StatKey, number>>; durationMs: number };

export interface TalentDef {
  id: string;
  kind: TalentKind;
  label: string;
  description: string;
  icon: string;
  /** Character level required before the first point can be spent. */
  levelReq: number;
  maxRank: number;
  /** Talent points the next rank costs; grows with rank. */
  costPerRank: number;
  /** Passives only: stats granted per rank. */
  perRank?: Partial<Record<StatKey, number>>;
  /** Passives only: percent-of-base stats granted per rank. */
  effect?: ActiveEffect;
  /** Actives only: seconds between casts at rank 1. */
  cooldown?: number;
  /** Actives only: fraction the cooldown shrinks per extra rank. */
  cooldownPerRank?: number;
  /** Actives only: how much the effect grows per rank, as a multiplier. */
  scalePerRank?: number;
}

export const TALENTS: TalentDef[] = [
  // -- passives -----------------------------------------------------------
  {
    id: 'might', kind: 'passive', label: 'talent.might', description: 'talent.might.desc',
    icon: 'sword', levelReq: 1, maxRank: 50, costPerRank: 1, perRank: { strength: 3, attack: 2 },
  },
  {
    id: 'finesse', kind: 'passive', label: 'talent.finesse', description: 'talent.finesse.desc',
    icon: 'dagger', levelReq: 1, maxRank: 50, costPerRank: 1,
    perRank: { agility: 3, critChance: 0.002 },
  },
  {
    id: 'toughness', kind: 'passive', label: 'talent.toughness', description: 'talent.toughness.desc',
    icon: 'shield', levelReq: 1, maxRank: 50, costPerRank: 1, perRank: { vitality: 3, armor: 2 },
  },
  {
    id: 'focus', kind: 'passive', label: 'talent.focus', description: 'talent.focus.desc',
    icon: 'orb', levelReq: 4, maxRank: 50, costPerRank: 1, perRank: { intellect: 3, spellPower: 2 },
  },
  {
    id: 'bloodthirst', kind: 'passive', label: 'talent.bloodthirst', description: 'talent.bloodthirst.desc',
    icon: 'potion_health', levelReq: 12, maxRank: 20, costPerRank: 2, perRank: { lifesteal: 0.004 },
  },
  {
    id: 'treasure_hunter', kind: 'passive', label: 'talent.treasureHunter',
    description: 'talent.treasureHunter.desc', icon: 'gold', levelReq: 8, maxRank: 25, costPerRank: 2,
    perRank: { goldFind: 0.02, magicFind: 0.015 },
  },
  {
    id: 'scholar', kind: 'passive', label: 'talent.scholar', description: 'talent.scholar.desc',
    icon: 'tome', levelReq: 6, maxRank: 25, costPerRank: 2, perRank: { xpGain: 0.02 },
  },
  {
    id: 'iron_skin', kind: 'passive', label: 'talent.ironSkin', description: 'talent.ironSkin.desc',
    icon: 'chest', levelReq: 20, maxRank: 15, costPerRank: 3, perRank: { damageReduction: 0.006, armorPct: 0.02 },
  },

  // -- actives ------------------------------------------------------------
  {
    id: 'power_strike', kind: 'active', label: 'talent.powerStrike', description: 'talent.powerStrike.desc',
    icon: 'mace', levelReq: 3, maxRank: 20, costPerRank: 1, cooldown: 8, cooldownPerRank: 0.02,
    scalePerRank: 0.18, effect: { type: 'strike', damageMult: 2.4 },
  },
  {
    id: 'cleave', kind: 'active', label: 'talent.cleave', description: 'talent.cleave.desc',
    icon: 'axe', levelReq: 10, maxRank: 20, costPerRank: 2, cooldown: 12, cooldownPerRank: 0.02,
    scalePerRank: 0.16, effect: { type: 'cleave', damageMult: 1.8 },
  },
  {
    id: 'arcane_bolt', kind: 'active', label: 'talent.arcaneBolt', description: 'talent.arcaneBolt.desc',
    icon: 'staff', levelReq: 8, maxRank: 20, costPerRank: 2, cooldown: 10, cooldownPerRank: 0.02,
    scalePerRank: 0.2, effect: { type: 'bolt', spellMult: 3.0 },
  },
  {
    id: 'second_wind', kind: 'active', label: 'talent.secondWind', description: 'talent.secondWind.desc',
    icon: 'potion_health', levelReq: 6, maxRank: 15, costPerRank: 2, cooldown: 20, cooldownPerRank: 0.025,
    scalePerRank: 0.15, effect: { type: 'heal', healPct: 0.16 },
  },
  {
    id: 'battle_fury', kind: 'active', label: 'talent.battleFury', description: 'talent.battleFury.desc',
    icon: 'elixir', levelReq: 15, maxRank: 15, costPerRank: 3, cooldown: 30, cooldownPerRank: 0.02,
    scalePerRank: 0.12,
    effect: { type: 'buff', stats: { attackSpeed: 0.3, critChance: 0.08 }, durationMs: 8000 },
  },
  {
    id: 'shield_wall', kind: 'active', label: 'talent.shieldWall', description: 'talent.shieldWall.desc',
    icon: 'shield', levelReq: 22, maxRank: 15, costPerRank: 3, cooldown: 35, cooldownPerRank: 0.02,
    scalePerRank: 0.1,
    effect: { type: 'buff', stats: { damageReduction: 0.18, armorPct: 0.4 }, durationMs: 10000 },
  },
];

export const TALENT_BY_ID: Record<string, TalentDef> = Object.fromEntries(TALENTS.map((t) => [t.id, t]));

export const ACTIVE_TALENTS = TALENTS.filter((t) => t.kind === 'active');
export const PASSIVE_TALENTS = TALENTS.filter((t) => t.kind === 'passive');

/** Points a given rank costs. Cost rises every five ranks to slow maxing. */
export function rankCost(def: TalentDef, currentRank: number): number {
  return def.costPerRank * (1 + Math.floor(currentRank / 5));
}

/** Cooldown in ms for an active at a given rank. */
export function talentCooldown(def: TalentDef, rank: number): number {
  if (!def.cooldown) return Infinity;
  const reduction = Math.min(0.6, (def.cooldownPerRank ?? 0) * (rank - 1));
  return def.cooldown * (1 - reduction) * 1000;
}

/** Effect strength multiplier at a given rank. */
export function talentScale(def: TalentDef, rank: number): number {
  return 1 + (def.scalePerRank ?? 0) * (rank - 1);
}
