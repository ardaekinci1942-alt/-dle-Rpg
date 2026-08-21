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
import { BASE_BY_ID, type EquipSlot, type Item, itemStats } from '../data/items';
import { PASSIVE_TALENTS } from '../data/skills';
import { STAT_META, type StatKey, type Stats, addStats, emptyStats } from '../data/stats';
import type { GameState } from './state';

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
export const MAX_LEVEL = 500;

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
  /** Rough overall power, shown on the character sheet. */
  power: number;
}

export interface BuffInstance {
  talentId: string;
  stats: Partial<Stats>;
  expiresAt: number;
}

export function deriveStats(state: GameState, buffs: BuffInstance[] = [], now = 0): Derived {
  const raw = emptyStats();
  addStats(raw, baseStatsForLevel(state.hero.level));
  addStats(raw, equipmentStats(state.equipment));
  addStats(raw, talentStats(state.hero.talents, state.hero.level));
  addStats(raw, ascensionStats(state.ascension.bonuses));
  for (const buff of buffs) {
    if (buff.expiresAt > now) addStats(raw, buff.stats);
  }

  const weapon = state.equipment.weapon;
  const weaponBase = weapon ? BASE_BY_ID[weapon.base] : undefined;
  const swing = weaponBase?.swing ?? UNARMED.swing;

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
    power: Math.round(
      attack * 3 + spellPower * 1.6 + armor * 1.4 + maxHp * 0.35 +
      (1 / attackInterval) * 120 + raw.critChance * 900,
    ),
  };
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
