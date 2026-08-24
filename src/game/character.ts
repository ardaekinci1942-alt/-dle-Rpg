/**
 * Character derivation: turns a `GameState` into the numbers combat reads.
 *
 * The pipeline is always the same three steps - collect flat contributions,
 * fold primary attributes into derived stats, then apply percent multipliers -
 * so a stat can be granted by gear, a talent, a buff or ascension without any
 * of those knowing about each other.
 */

import { clamp } from '../core/format';
import { powerCurve } from '../data/zones';
import { researchStats } from './research';
import { petStats } from './pets';
import {
  BASE_BY_ID, type BuildTag, type EquipSlot, type Item, SET_BY_ID, itemStats, weaponSwing,
} from '../data/items';
import { PASSIVE_TALENTS } from '../data/skills';
import { FORGE_UPGRADES } from '../data/upgrades';
import {
  STAT_AFFINITY, STAT_META, type StatKey, type Stats, addStats, emptyStats,
} from '../data/stats';
import type { BuffInstance, GameState } from './state';

export type { BuffInstance };

/** Unarmed fallback so a naked character can still make progress. */
export const UNARMED = { attack: 3, swing: 2.0 };

// --------------------------------------------------------------------------
// levelling
// --------------------------------------------------------------------------
/**
 * Hard ceiling on character level.
 *
 * Not a balance decision so much as an arithmetic one: `powerCurve` is
 * exponential, and past roughly level 9,400 it exceeds what a float64 can
 * hold. Every stat then becomes Infinity, every damage roll becomes NaN, and
 * the simulation silently stops producing kills. Capping far below that keeps
 * every number in the game comfortably finite forever.
 */
/**
 * The ceiling.
 *
 * Ten thousand rather than five hundred. The old cap was not a design choice -
 * it was the point at which the old power curve overflowed float64. With the
 * curve eased above its knee the numbers stay finite for thousands more
 * levels, and the endless chapters give those levels somewhere to be spent.
 */
export const MAX_LEVEL = 9999;

/**
 * XP required to go from `level` to `level + 1`.
 *
 * This has to grow on the same curve as the XP a kill awards. Kill rewards
 * scale with `powerCurve(level)` (through enemy scaling) and again with the
 * zone's reward multiplier; a polynomial threshold against exponential income
 * means each kill buys more levels than the last, and the character runs away
 * to level 9,000 inside a few hours of idling.
 *
 * The exponent below absorbs both growth sources, leaving roughly 20 kills per
 * level early and 60 in the endgame.
 */
export function xpToNext(level: number): number {
  if (level >= MAX_LEVEL) return Infinity;
  return Math.floor(120 * Math.pow(powerCurve(level), 0.78) * (1 + level * 0.01));
}

/** Talent points awarded on reaching `level`. Every fifth level gives extra. */
export function talentPointsFor(level: number): number {
  return 1 + (level % 5 === 0 ? 2 : 0);
}

// --------------------------------------------------------------------------
// contributions
// --------------------------------------------------------------------------
/**
 * Attributes and flat stats granted purely by character level.
 *
 * These follow the same `powerCurve` as gear and enemies. Levels alone are
 * deliberately not enough to carry a run - the coefficients are small so gear
 * remains the dominant power source - but they keep an under-geared character
 * from falling off the curve entirely.
 */
export function baseStatsForLevel(level: number): Partial<Stats> {
  const curve = powerCurve(level);
  return {
    strength: 5 * curve,
    agility: 5 * curve,
    vitality: 8 * curve,
    intellect: 5 * curve,
    maxHp: 110 * curve,
    hpRegen: 1.6 * curve,
  };
}

/**
 * Passive talent contributions.
 *
 * Flat grants are multiplied by the curve at the character's level, otherwise
 * a rank bought at level 5 would be worthless by level 50 and the whole tree
 * would decay into a no-op.
 */
export function talentStats(talents: Record<string, number>, level: number): Partial<Stats> {
  const out = emptyStats();
  const curve = powerCurve(level);
  for (const def of PASSIVE_TALENTS) {
    const rank = talents[def.id] ?? 0;
    if (rank <= 0 || !def.perRank) continue;
    for (const [key, per] of Object.entries(def.perRank) as [StatKey, number][]) {
      out[key] += per * rank * (STAT_META[key].format === 'percent' ? 1 : curve * 0.2);
    }
  }
  return out;
}

export function equipmentStats(equipment: Record<EquipSlot, Item | null>): Partial<Stats> {
  const out = emptyStats();
  for (const item of Object.values(equipment)) {
    if (item) addStats(out, itemStats(item));
  }
  return out;
}

/** How many pieces of each set are currently worn. */
export function setCounts(equipment: Record<EquipSlot, Item | null>): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const item of Object.values(equipment)) {
    if (item?.set) counts[item.set] = (counts[item.set] ?? 0) + 1;
  }
  return counts;
}

export interface ActiveSetBonus {
  setId: string;
  pieces: number;
  /** Tiers whose piece requirement is met. */
  active: number[];
  /** The next tier's piece requirement, if there is one. */
  next: number | null;
}

export function activeSets(equipment: Record<EquipSlot, Item | null>): ActiveSetBonus[] {
  const out: ActiveSetBonus[] = [];
  for (const [setId, pieces] of Object.entries(setCounts(equipment))) {
    const def = SET_BY_ID[setId];
    if (!def) continue;
    const active = def.tiers.filter((t) => pieces >= t.pieces).map((t) => t.pieces);
    const next = def.tiers.find((t) => pieces < t.pieces)?.pieces ?? null;
    out.push({ setId, pieces, active, next });
  }
  return out;
}

/**
 * Set bonuses, scaled to the wearer's level.
 *
 * Percentage entries are used as written; flat ones ride the power curve, or a
 * six-piece bonus earned at level 20 would be worthless by level 80 and the
 * set would quietly stop being a build.
 */
export function setStats(equipment: Record<EquipSlot, Item | null>, level: number): Partial<Stats> {
  const out = emptyStats();
  const curve = powerCurve(level);
  for (const [setId, pieces] of Object.entries(setCounts(equipment))) {
    const def = SET_BY_ID[setId];
    if (!def) continue;
    for (const tier of def.tiers) {
      if (pieces < tier.pieces) continue;
      for (const [key, value] of Object.entries(tier.stats) as [StatKey, number][]) {
        if (!value) continue;
        out[key] += STAT_META[key].format === 'percent' ? value : value * curve;
      }
    }
  }
  return out;
}

/**
 * Permanent smithy upgrades bought with gold.
 *
 * Percent stats only, so however deep the ladder goes it can never outrun the
 * caps combat clamps to - the sink absorbs unlimited income without breaking
 * the difficulty curve.
 */
export function forgeStats(levels: Record<string, number>): Partial<Stats> {
  const out = emptyStats();
  for (const def of FORGE_UPGRADES) {
    const level = levels[def.id] ?? 0;
    if (level > 0) out[def.stat] += def.perLevel * Math.min(level, def.maxLevel);
  }
  return out;
}

/** Permanent multipliers bought with aether after an ascension. */
export const ASCENSION_BONUSES: Record<string, { label: string; icon: string; perPoint: Partial<Stats> }> = {
  aether_might: { label: 'ascend.might', icon: 'sword', perPoint: { attackPct: 0.05 } },
  aether_ward: { label: 'ascend.ward', icon: 'shield', perPoint: { maxHpPct: 0.05, damageReduction: 0.004 } },
  aether_greed: { label: 'ascend.greed', icon: 'gold', perPoint: { goldFind: 0.12, magicFind: 0.08 } },
  aether_insight: { label: 'ascend.insight', icon: 'tome', perPoint: { xpGain: 0.1 } },
};

export function ascensionStats(bonuses: Record<string, number>): Partial<Stats> {
  const out = emptyStats();
  for (const [id, points] of Object.entries(bonuses)) {
    const def = ASCENSION_BONUSES[id];
    if (!def || points <= 0) continue;
    for (const [key, per] of Object.entries(def.perPoint) as [StatKey, number][]) {
      out[key] += per * points;
    }
  }
  return out;
}

// --------------------------------------------------------------------------
// the derived sheet
// --------------------------------------------------------------------------
export interface Derived {
  /** Every flat contribution before attributes fold in. */
  raw: Stats;
  attack: number;
  spellPower: number;
  armor: number;
  maxHp: number;
  hpRegen: number;
  critChance: number;
  critDamage: number;
  /** Attacks per second, already including weapon swing time. */
  attacksPerSecond: number;
  attackInterval: number;
  lifesteal: number;
  dodge: number;
  blockChance: number;
  damageReduction: number;
  goldFind: number;
  magicFind: number;
  xpGain: number;

  // -- build-defining -----------------------------------------------------
  /** Fraction of enemy armour ignored. */
  armorPen: number;
  /** Chance a swing lands twice. */
  doubleStrike: number;
  /** Enemies below this fraction of health are finished instantly. */
  executeThreshold: number;
  /** Extra damage against bosses. */
  bossDamage: number;
  /** Fraction shaved off every ability cooldown. */
  cooldownReduction: number;
  /** Multiplier on ability damage and healing. */
  skillPower: number;
  /** Flat elemental damage added to every hit. */
  fireDamage: number;
  coldDamage: number;
  lightningDamage: number;
  elementalTotal: number;
  /** Damage returned to an attacker. */
  thorns: number;

  /** Rough overall power, shown on the character sheet. */
  power: number;
  /** Which archetype the current gear and talents add up to. */
  build: BuildTag | null;
}

export function deriveStats(state: GameState, buffs: BuffInstance[] = [], now = 0): Derived {
  // `sourced` holds only what the player chose - gear, talents, sets,
  // ascension, buffs. `raw` adds what levelling grants on top. Combat reads
  // `raw`; the build readout reads `sourced`, because levels hand vitality and
  // hit points to everyone and would make every character read as defensive.
  const sourced = emptyStats();
  addStats(sourced, equipmentStats(state.equipment));
  addStats(sourced, talentStats(state.hero.talents, state.hero.level));
  addStats(sourced, setStats(state.equipment, state.hero.level));
  addStats(sourced, forgeStats(state.forge));
  addStats(sourced, ascensionStats(state.ascension.bonuses));
  // Research first, then pets: research carries `petPower`, and a companion
  // has to be multiplied by the bonus that is meant to multiply it.
  const research = researchStats(state);
  addStats(sourced, research);
  addStats(sourced, petStats(state, research.petPower));
  for (const buff of buffs) {
    if (buff.expiresAt > now) addStats(sourced, buff.stats);
  }

  const raw = emptyStats();
  addStats(raw, baseStatsForLevel(state.hero.level));
  addStats(raw, sourced);

  const swing = state.equipment.weapon ? weaponSwing(state.equipment.weapon) : UNARMED.swing;

  // Attributes fold in here rather than at the source so that a point of
  // Strength is worth the same whether it came from a level or a ring.
  const attack = (raw.attack + raw.strength * 0.9 + UNARMED.attack) * (1 + raw.attackPct);
  const spellPower = (raw.spellPower + raw.intellect * 1.25) * (1 + raw.attackPct * 0.5);
  const armor = (raw.armor + raw.vitality * 0.45) * (1 + raw.armorPct);
  const maxHp = Math.max(1, (raw.maxHp + raw.vitality * 9) * (1 + raw.maxHpPct));

  // Attributes are flat stats and therefore ride the power curve. Any
  // *percentage* derived from one must be normalised by the curve at this
  // level, otherwise agility alone drives attack speed, crit and dodge into
  // their caps within a few zones and every build converges.
  const curve = powerCurve(state.hero.level);
  const agility = raw.agility / curve;

  const attackSpeedMult = 1 + raw.attackSpeed + agility * 0.003;
  const attackInterval = Math.max(0.15, swing / attackSpeedMult);

  return {
    raw,
    attack,
    spellPower,
    armor,
    maxHp,
    hpRegen: raw.hpRegen + raw.vitality * 0.06,
    critChance: clamp(0.05 + raw.critChance + agility * 0.0025, 0, 0.9),
    critDamage: 1.5 + raw.critDamage,
    attacksPerSecond: 1 / attackInterval,
    attackInterval,
    lifesteal: clamp(raw.lifesteal, 0, 0.5),
    dodge: clamp(raw.dodge + agility * 0.0012, 0, 0.6),
    blockChance: clamp(raw.blockChance, 0, 0.6),
    damageReduction: clamp(raw.damageReduction, 0, 0.75),
    goldFind: raw.goldFind,
    magicFind: raw.magicFind,
    xpGain: raw.xpGain,

    armorPen: clamp(raw.armorPen, 0, 0.85),
    doubleStrike: clamp(raw.doubleStrike, 0, 0.85),
    // Capped low on purpose: execute is a pace tool for clearing trash, not a
    // way to delete bosses from half health.
    executeThreshold: clamp(raw.executeThreshold, 0, 0.30),
    bossDamage: raw.bossDamage,
    cooldownReduction: clamp(raw.cooldownReduction, 0, 0.70),
    skillPower: raw.skillPower,
    fireDamage: raw.fireDamage,
    coldDamage: raw.coldDamage,
    lightningDamage: raw.lightningDamage,
    elementalTotal: raw.fireDamage + raw.coldDamage + raw.lightningDamage,
    thorns: raw.thorns,

    power: Math.round(
      attack * 3 + spellPower * 1.6 + armor * 1.4 + maxHp * 0.35 +
      (raw.fireDamage + raw.coldDamage + raw.lightningDamage) * 2.4 +
      (1 / attackInterval) * 120 + raw.critChance * 900 +
      raw.doubleStrike * 700 + raw.armorPen * 500,
    ),
    build: dominantBuild(sourced, state.hero.level),
  };
}

/**
 * The archetype a character has drifted into.
 *
 * Read off what the player *chose* - gear, talents, sets, buffs - and never
 * from the stats levelling hands out for free. Levels grant vitality and hit
 * points to everyone, so including them makes every character in the game
 * read as a defensive build regardless of what they are actually wearing.
 */
const BUILD_FLOOR = 1;

export function dominantBuild(sourced: Stats, level: number): BuildTag | null {
  // Calibrated against the *normalised* scale below, not raw stat magnitudes:
  // a flat stat arrives divided by the power curve (single digits), while a
  // percentage arrives as a fraction. Weights taken from `itemScore`, which
  // works in raw units, would let one percentage outweigh a whole armour set.
  const weights: Partial<Record<StatKey, number>> = {
    // percentages
    attackSpeed: 40, doubleStrike: 45, lifesteal: 45,
    critChance: 45, critDamage: 18, armorPen: 40, executeThreshold: 120,
    skillPower: 30, cooldownReduction: 45,
    blockChance: 30, damageReduction: 80,
    // flat, already divided by the curve
    spellPower: 1.6, fireDamage: 1.8, coldDamage: 1.8, lightningDamage: 1.8,
    armor: 1.5, maxHp: 0.35, thorns: 1.2,
    // The attributes are half the suffix pool and most of what the passive
    // talents grant; leaving them out meant a character built entirely out of
    // 'of the Bear' rolls and ranks in Might read as having no build at all.
    // `attack` stays out on purpose - every archetype wants it, so counting it
    // would make all four read as fury.
    strength: 1.6, agility: 1.6, intellect: 1.6, vitality: 1.6,
  };

  // Flat stats ride the power curve while percentages do not, so at level 100
  // an armour number would outweigh every percentage in the game. Dividing the
  // flat ones back out puts both kinds in comparable units.
  const curve = powerCurve(level);
  const tally: Record<BuildTag, number> = { fury: 0, precision: 0, arcana: 0, bulwark: 0 };
  for (const [key, weight] of Object.entries(weights) as [StatKey, number][]) {
    const tag = STAT_AFFINITY[key];
    if (!tag) continue;
    const value = sourced[key] ?? 0;
    tally[tag] += (STAT_META[key].format === 'percent' ? value : value / curve) * weight;
  }

  const entries = Object.entries(tally) as [BuildTag, number][];
  entries.sort((a, b) => b[1] - a[1]);
  const [top, second] = entries;
  // Enough evidence to be worth naming. The starting sword's crit implicit
  // alone scores 0.02 and a first full kit scores about thirty, so a character
  // who has chosen almost nothing yet is unlabelled rather than being told
  // they are a precision build on the strength of one rolled percentage.
  if (!top || top[1] < BUILD_FLOOR) return null;
  // Only claim an archetype when one lead is clear; otherwise the label would
  // flicker between two on every drop.
  return second && top[1] < second[1] * 1.25 ? null : top[0];
}

/**
 * Which hero sprite tier to draw, based on how much gear is worn and how good
 * it is. Gear visibly changing the character is most of what makes an idle
 * game's power curve feel real.
 */
export function heroTierFor(state: GameState): string {
  const worn = Object.values(state.equipment).filter(Boolean) as Item[];
  if (!worn.length) return 'novice';
  const rarityRank = { common: 0, uncommon: 1, rare: 2, epic: 3, legendary: 4, mythic: 5 };
  const best = Math.max(...worn.map((i) => rarityRank[i.rarity]));
  const coverage = worn.length / 9;

  if (coverage >= 0.75 && best >= 4) return 'champion';
  if (coverage >= 0.55 && best >= 2) return 'knight';
  if (coverage >= 0.3) return 'adventurer';
  return 'novice';
}

/** Which held-weapon overlay to draw. */
export function heroWeaponArt(state: GameState): string | null {
  const weapon = state.equipment.weapon;
  if (!weapon) return null;
  return BASE_BY_ID[weapon.base]?.art ?? null;
}
