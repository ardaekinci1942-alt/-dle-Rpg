/**
 * Talents: passive ranks and auto-cast active abilities.
 *
 * Everything the player spends talent points on lands in one list. Passives
 * fold into the aggregated `Stats` record; actives are driven by the combat
 * loop, which fires them the moment their cooldown is up - there is no manual
 * casting anywhere in the game, which is the point of the genre.
 */

import type { BuildTag } from './items';
import type { StatKey } from './stats';

export type TalentKind = 'passive' | 'active';

/**
 * The element a spell carries.
 *
 * Not decoration: fire leaves a burn, cold slows what it hits, lightning
 * reaches the whole pack. It is also what the renderer colours the projectile
 * by, so what a spell does and what it looks like cannot drift apart.
 */
export type SpellElement = 'fire' | 'cold' | 'lightning' | 'arcane' | 'void';

/** What an active ability does when it fires. */
export type ActiveEffect =
  | { type: 'strike'; damageMult: number }        // one big weapon hit
  | { type: 'cleave'; damageMult: number }        // weapon hit + bleed over time
  | { type: 'bolt'; spellMult: number; element: SpellElement }   // focused spell
  | { type: 'nova'; spellMult: number; element: SpellElement }   // spell on the whole pack
  | { type: 'heal'; healPct: number }             // restore % of max hp
  | { type: 'drain'; spellMult: number; element: SpellElement }  // spell hit that heals
  | { type: 'volley'; damageMult: number; hits: number }         // several fast weapon hits
  | { type: 'buff'; stats: Partial<Record<StatKey, number>>; durationMs: number };

export interface TalentDef {
  id: string;
  kind: TalentKind;
  /**
   * Which archetype this talent serves. Points are not restricted by branch -
   * a hybrid is a legitimate choice - but grouping them is what lets a player
   * see a build in the tree instead of a list.
   */
  branch: BuildTag | 'core';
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
  // ======================================================================
  // Fury - swing faster, hit more often, drink the difference back
  // ======================================================================
  {
    id: 'might', kind: 'passive', branch: 'fury', label: 'talent.might',
    description: 'talent.might.desc', icon: 'sword', levelReq: 1, maxRank: 50, costPerRank: 1,
    perRank: { strength: 3, attack: 2 },
  },
  {
    id: 'frenzy', kind: 'passive', branch: 'fury', label: 'talent.frenzy',
    description: 'talent.frenzy.desc', icon: 'gloves', levelReq: 7, maxRank: 25, costPerRank: 2,
    perRank: { attackSpeed: 0.008 },
  },
  {
    id: 'onslaught', kind: 'passive', branch: 'fury', label: 'talent.onslaught',
    description: 'talent.onslaught.desc', icon: 'axe', levelReq: 16, maxRank: 20, costPerRank: 3,
    perRank: { doubleStrike: 0.010 },
  },
  {
    id: 'bloodthirst', kind: 'passive', branch: 'fury', label: 'talent.bloodthirst',
    description: 'talent.bloodthirst.desc', icon: 'potion_health', levelReq: 12, maxRank: 20,
    costPerRank: 2, perRank: { lifesteal: 0.004 },
  },

  // ======================================================================
  // Precision - land the hit that matters and finish what is already dying
  // ======================================================================
  {
    id: 'finesse', kind: 'passive', branch: 'precision', label: 'talent.finesse',
    description: 'talent.finesse.desc', icon: 'dagger', levelReq: 1, maxRank: 50, costPerRank: 1,
    perRank: { agility: 3, critChance: 0.002 },
  },
  {
    id: 'deadeye', kind: 'passive', branch: 'precision', label: 'talent.deadeye',
    description: 'talent.deadeye.desc', icon: 'bow', levelReq: 9, maxRank: 25, costPerRank: 2,
    perRank: { critDamage: 0.05 },
  },
  {
    id: 'sunder', kind: 'passive', branch: 'precision', label: 'talent.sunder',
    description: 'talent.sunder.desc', icon: 'spear', levelReq: 14, maxRank: 20, costPerRank: 2,
    perRank: { armorPen: 0.012 },
  },
  {
    id: 'executioner', kind: 'passive', branch: 'precision', label: 'talent.executioner',
    description: 'talent.executioner.desc', icon: 'scroll', levelReq: 24, maxRank: 12,
    costPerRank: 4, perRank: { executeThreshold: 0.010 },
  },

  // ======================================================================
  // Arcana - abilities and elements instead of swings
  // ======================================================================
  {
    id: 'focus', kind: 'passive', branch: 'arcana', label: 'talent.focus',
    description: 'talent.focus.desc', icon: 'orb', levelReq: 4, maxRank: 50, costPerRank: 1,
    perRank: { intellect: 3, spellPower: 2 },
  },
  {
    id: 'conduit', kind: 'passive', branch: 'arcana', label: 'talent.conduit',
    description: 'talent.conduit.desc', icon: 'staff', levelReq: 10, maxRank: 25, costPerRank: 2,
    perRank: { skillPower: 0.025 },
  },
  {
    id: 'alacrity', kind: 'passive', branch: 'arcana', label: 'talent.alacrity',
    description: 'talent.alacrity.desc', icon: 'elixir', levelReq: 18, maxRank: 20, costPerRank: 3,
    perRank: { cooldownReduction: 0.012 },
  },
  {
    id: 'elementalism', kind: 'passive', branch: 'arcana', label: 'talent.elementalism',
    description: 'talent.elementalism.desc', icon: 'shard', levelReq: 13, maxRank: 25,
    costPerRank: 2, perRank: { fireDamage: 1.2, coldDamage: 1.2, lightningDamage: 1.2 },
  },

  // ======================================================================
  // Bulwark - outlast rather than outrun
  // ======================================================================
  {
    id: 'toughness', kind: 'passive', branch: 'bulwark', label: 'talent.toughness',
    description: 'talent.toughness.desc', icon: 'shield', levelReq: 1, maxRank: 50, costPerRank: 1,
    perRank: { vitality: 3, armor: 2 },
  },
  {
    id: 'iron_skin', kind: 'passive', branch: 'bulwark', label: 'talent.ironSkin',
    description: 'talent.ironSkin.desc', icon: 'chest', levelReq: 20, maxRank: 15, costPerRank: 3,
    perRank: { damageReduction: 0.006, armorPct: 0.02 },
  },
  {
    id: 'retribution', kind: 'passive', branch: 'bulwark', label: 'talent.retribution',
    description: 'talent.retribution.desc', icon: 'mace', levelReq: 15, maxRank: 20, costPerRank: 2,
    perRank: { thorns: 2.2 },
  },

  // ======================================================================
  // Core - useful to every build
  // ======================================================================
  {
    id: 'butchery', kind: 'passive', branch: 'fury', label: 'talent.butchery',
    description: 'talent.butchery.desc', icon: 'dagger', levelReq: 20, maxRank: 60, costPerRank: 2,
    perRank: { executeThreshold: 0.0018, attack: 3 },
  },
  {
    id: 'marksman', kind: 'passive', branch: 'precision', label: 'talent.marksman',
    description: 'talent.marksman.desc', icon: 'bow', levelReq: 20, maxRank: 60, costPerRank: 2,
    perRank: { critDamage: 0.012, agility: 2 },
  },
  {
    id: 'resonance', kind: 'passive', branch: 'arcana', label: 'talent.resonance',
    description: 'talent.resonance.desc', icon: 'orb', levelReq: 20, maxRank: 60, costPerRank: 2,
    perRank: { skillPower: 0.006, spellPower: 3 },
  },
  {
    id: 'immovable', kind: 'passive', branch: 'bulwark', label: 'talent.immovable',
    description: 'talent.immovable.desc', icon: 'shield', levelReq: 20, maxRank: 60, costPerRank: 2,
    perRank: { blockChance: 0.0022, armor: 4 },
  },
  {
    id: 'beastmaster', kind: 'passive', branch: 'core', label: 'talent.beastmaster',
    description: 'talent.beastmaster.desc', icon: 'amulet', levelReq: 25, maxRank: 40, costPerRank: 2,
    perRank: { petPower: 0.012 },
  },
  {
    id: 'delver', kind: 'passive', branch: 'core', label: 'talent.delver',
    description: 'talent.delver.desc', icon: 'key', levelReq: 25, maxRank: 30, costPerRank: 2,
    perRank: { dungeonYield: 0.010 },
  },
  {
    id: 'treasure_hunter', kind: 'passive', branch: 'core', label: 'talent.treasureHunter',
    description: 'talent.treasureHunter.desc', icon: 'gold', levelReq: 8, maxRank: 25,
    costPerRank: 2, perRank: { goldFind: 0.02, magicFind: 0.015 },
  },
  {
    id: 'scholar', kind: 'passive', branch: 'core', label: 'talent.scholar',
    description: 'talent.scholar.desc', icon: 'tome', levelReq: 6, maxRank: 25, costPerRank: 2,
    perRank: { xpGain: 0.02 },
  },
  {
    id: 'giantslayer', kind: 'passive', branch: 'core', label: 'talent.giantslayer',
    description: 'talent.giantslayer.desc', icon: 'helm', levelReq: 22, maxRank: 20,
    costPerRank: 2, perRank: { bossDamage: 0.03 },
  },

  // ======================================================================
  // Abilities
  // ======================================================================
  {
    id: 'power_strike', kind: 'active', branch: 'fury', label: 'talent.powerStrike',
    description: 'talent.powerStrike.desc', icon: 'mace', levelReq: 3, maxRank: 20, costPerRank: 1,
    cooldown: 8, cooldownPerRank: 0.02, scalePerRank: 0.18,
    effect: { type: 'strike', damageMult: 2.4 },
  },
  {
    id: 'cleave', kind: 'active', branch: 'fury', label: 'talent.cleave',
    description: 'talent.cleave.desc', icon: 'axe', levelReq: 10, maxRank: 20, costPerRank: 2,
    cooldown: 12, cooldownPerRank: 0.02, scalePerRank: 0.16,
    effect: { type: 'cleave', damageMult: 1.8 },
  },
  {
    id: 'arcane_bolt', kind: 'active', branch: 'arcana', label: 'talent.arcaneBolt',
    description: 'talent.arcaneBolt.desc', icon: 'staff', levelReq: 8, maxRank: 20, costPerRank: 2,
    cooldown: 10, cooldownPerRank: 0.02, scalePerRank: 0.2,
    effect: { type: 'bolt', spellMult: 3.0, element: 'arcane' },
  },
  {
    id: 'firebolt', kind: 'active', branch: 'arcana', label: 'talent.firebolt',
    description: 'talent.firebolt.desc', icon: 'tome', levelReq: 12, maxRank: 20,
    costPerRank: 2, cooldown: 9, cooldownPerRank: 0.02, scalePerRank: 0.18,
    effect: { type: 'bolt', spellMult: 2.4, element: 'fire' },
  },
  {
    id: 'frost_nova', kind: 'active', branch: 'arcana', label: 'talent.frostNova',
    description: 'talent.frostNova.desc', icon: 'orb', levelReq: 20, maxRank: 20,
    costPerRank: 2, cooldown: 16, cooldownPerRank: 0.02, scalePerRank: 0.16,
    effect: { type: 'nova', spellMult: 1.9, element: 'cold' },
  },
  {
    id: 'chain_lightning', kind: 'active', branch: 'arcana', label: 'talent.chainLightning',
    description: 'talent.chainLightning.desc', icon: 'shard', levelReq: 28, maxRank: 20,
    costPerRank: 3, cooldown: 14, cooldownPerRank: 0.02, scalePerRank: 0.18,
    effect: { type: 'nova', spellMult: 2.2, element: 'lightning' },
  },
  {
    id: 'second_wind', kind: 'active', branch: 'bulwark', label: 'talent.secondWind',
    description: 'talent.secondWind.desc', icon: 'potion_health', levelReq: 6, maxRank: 15,
    costPerRank: 2, cooldown: 20, cooldownPerRank: 0.025, scalePerRank: 0.15,
    effect: { type: 'heal', healPct: 0.16 },
  },
  {
    id: 'battle_fury', kind: 'active', branch: 'fury', label: 'talent.battleFury',
    description: 'talent.battleFury.desc', icon: 'elixir', levelReq: 15, maxRank: 15,
    costPerRank: 3, cooldown: 30, cooldownPerRank: 0.02, scalePerRank: 0.12,
    effect: { type: 'buff', stats: { attackSpeed: 0.3, critChance: 0.08 }, durationMs: 8000 },
  },
  {
    id: 'shield_wall', kind: 'active', branch: 'bulwark', label: 'talent.shieldWall',
    description: 'talent.shieldWall.desc', icon: 'shield', levelReq: 22, maxRank: 15,
    costPerRank: 3, cooldown: 35, cooldownPerRank: 0.02, scalePerRank: 0.1,
    effect: { type: 'buff', stats: { damageReduction: 0.18, armorPct: 0.4 }, durationMs: 10000 },
  },
  {
    id: 'whirlwind', kind: 'active', branch: 'fury', label: 'talent.whirlwind',
    description: 'talent.whirlwind.desc', icon: 'axe', levelReq: 26, maxRank: 20, costPerRank: 3,
    cooldown: 13, cooldownPerRank: 0.02, scalePerRank: 0.17,
    effect: { type: 'volley', damageMult: 1.1, hits: 4 },
  },
  {
    id: 'rain_of_arrows', kind: 'active', branch: 'precision', label: 'talent.rainOfArrows',
    description: 'talent.rainOfArrows.desc', icon: 'bow', levelReq: 14, maxRank: 20, costPerRank: 2,
    cooldown: 11, cooldownPerRank: 0.02, scalePerRank: 0.18,
    effect: { type: 'volley', damageMult: 0.85, hits: 5 },
  },
  {
    id: 'soul_drain', kind: 'active', branch: 'arcana', label: 'talent.soulDrain',
    description: 'talent.soulDrain.desc', icon: 'tome', levelReq: 24, maxRank: 20, costPerRank: 3,
    cooldown: 15, cooldownPerRank: 0.02, scalePerRank: 0.18,
    effect: { type: 'drain', spellMult: 2.2, element: 'void' },
  },
  {
    id: 'meteor', kind: 'active', branch: 'arcana', label: 'talent.meteor',
    description: 'talent.meteor.desc', icon: 'shard', levelReq: 40, maxRank: 20, costPerRank: 4,
    cooldown: 24, cooldownPerRank: 0.02, scalePerRank: 0.22,
    effect: { type: 'nova', spellMult: 5.2, element: 'fire' },
  },
  {
    id: 'stoneform', kind: 'active', branch: 'bulwark', label: 'talent.stoneform',
    description: 'talent.stoneform.desc', icon: 'chest', levelReq: 34, maxRank: 15, costPerRank: 3,
    cooldown: 40, cooldownPerRank: 0.02, scalePerRank: 0.1,
    effect: { type: 'buff', stats: { armorPct: 0.7, thorns: 40, blockChance: 0.15 }, durationMs: 12000 },
  },
  {
    id: 'war_cry', kind: 'active', branch: 'core', label: 'talent.warCry',
    description: 'talent.warCry.desc', icon: 'helm', levelReq: 30, maxRank: 15, costPerRank: 3,
    cooldown: 32, cooldownPerRank: 0.02, scalePerRank: 0.12,
    effect: { type: 'buff', stats: { attackPct: 0.25, petPower: 0.4, goldFind: 0.3 }, durationMs: 12000 },
  },
  {
    id: 'mark_of_death', kind: 'active', branch: 'precision', label: 'talent.markOfDeath',
    description: 'talent.markOfDeath.desc', icon: 'dagger', levelReq: 19, maxRank: 15,
    costPerRank: 3, cooldown: 28, cooldownPerRank: 0.02, scalePerRank: 0.12,
    effect: {
      type: 'buff',
      stats: { critDamage: 0.6, armorPen: 0.25, executeThreshold: 0.05 },
      durationMs: 9000,
    },
  },
];

/** Branch order used by the talent screen. */
export const BRANCHES = ['fury', 'precision', 'arcana', 'bulwark', 'core'] as const;
export type Branch = (typeof BRANCHES)[number];

export function talentsOfBranch(branch: Branch): TalentDef[] {
  return TALENTS.filter((t) => t.branch === branch);
}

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
