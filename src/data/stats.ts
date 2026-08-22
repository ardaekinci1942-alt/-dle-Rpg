/**
 * The stat vocabulary.
 *
 * Every source of power in the game - levels, gear, affixes, skills, buffs,
 * ascension - contributes to one flat `Stats` record. Combat then reads only
 * from the aggregated record, so a new item type or buff never needs combat
 * code to change.
 */

export const STAT_KEYS = [
  // primary attributes
  'strength',
  'agility',
  'vitality',
  'intellect',
  // flat offence
  'attack',
  'spellPower',
  // flat defence
  'armor',
  'maxHp',
  'hpRegen',
  // rates and multipliers (stored as fractions: 0.05 = 5%)
  'attackPct',
  'armorPct',
  'maxHpPct',
  'critChance',
  'critDamage',
  'attackSpeed',
  'lifesteal',
  'dodge',
  'blockChance',
  'damageReduction',
  'thorns',
  // -- build-defining offence -------------------------------------------
  // Each of these exists to make one way of building the character feel
  // different, not just stronger: penetration rescues raw damage against
  // armoured zones, double strike rewards attack speed, execute rewards
  // clearing packs fast, and the elements each carry their own rider.
  'armorPen',
  'doubleStrike',
  'executeThreshold',
  'bossDamage',
  'cooldownReduction',
  'skillPower',
  'fireDamage',
  'coldDamage',
  'lightningDamage',
  // rewards
  'goldFind',
  'magicFind',
  'xpGain',
  // -- yields --------------------------------------------------------------
  // Not combat stats: these scale what a *system* pays out rather than what a
  // swing does. They live in the same record because that record is how every
  // bonus in the game aggregates, and a second parallel one would need its own
  // copy of every source that feeds it.
  'petPower',
  'dungeonYield',
  'aetherGain',
] as const;

export type StatKey = (typeof STAT_KEYS)[number];
export type Stats = Record<StatKey, number>;

/** How a stat is written on a tooltip. */
export type StatFormat = 'flat' | 'percent';

export interface StatMeta {
  key: StatKey;
  /** i18n key for the display name. */
  label: string;
  format: StatFormat;
  /** Primary attributes get their own tooltip block. */
  primary: boolean;
  /** Higher is better for every stat we ship, but keep it explicit. */
  higherIsBetter: boolean;
}

export const STAT_META: Record<StatKey, StatMeta> = {
  strength: { key: 'strength', label: 'stat.strength', format: 'flat', primary: true, higherIsBetter: true },
  agility: { key: 'agility', label: 'stat.agility', format: 'flat', primary: true, higherIsBetter: true },
  vitality: { key: 'vitality', label: 'stat.vitality', format: 'flat', primary: true, higherIsBetter: true },
  intellect: { key: 'intellect', label: 'stat.intellect', format: 'flat', primary: true, higherIsBetter: true },

  attack: { key: 'attack', label: 'stat.attack', format: 'flat', primary: false, higherIsBetter: true },
  spellPower: { key: 'spellPower', label: 'stat.spellPower', format: 'flat', primary: false, higherIsBetter: true },
  armor: { key: 'armor', label: 'stat.armor', format: 'flat', primary: false, higherIsBetter: true },
  maxHp: { key: 'maxHp', label: 'stat.maxHp', format: 'flat', primary: false, higherIsBetter: true },
  hpRegen: { key: 'hpRegen', label: 'stat.hpRegen', format: 'flat', primary: false, higherIsBetter: true },

  attackPct: { key: 'attackPct', label: 'stat.attackPct', format: 'percent', primary: false, higherIsBetter: true },
  armorPct: { key: 'armorPct', label: 'stat.armorPct', format: 'percent', primary: false, higherIsBetter: true },
  maxHpPct: { key: 'maxHpPct', label: 'stat.maxHpPct', format: 'percent', primary: false, higherIsBetter: true },
  critChance: { key: 'critChance', label: 'stat.critChance', format: 'percent', primary: false, higherIsBetter: true },
  critDamage: { key: 'critDamage', label: 'stat.critDamage', format: 'percent', primary: false, higherIsBetter: true },
  attackSpeed: { key: 'attackSpeed', label: 'stat.attackSpeed', format: 'percent', primary: false, higherIsBetter: true },
  lifesteal: { key: 'lifesteal', label: 'stat.lifesteal', format: 'percent', primary: false, higherIsBetter: true },
  dodge: { key: 'dodge', label: 'stat.dodge', format: 'percent', primary: false, higherIsBetter: true },
  blockChance: { key: 'blockChance', label: 'stat.blockChance', format: 'percent', primary: false, higherIsBetter: true },
  damageReduction: {
    key: 'damageReduction', label: 'stat.damageReduction', format: 'percent', primary: false, higherIsBetter: true,
  },
  thorns: { key: 'thorns', label: 'stat.thorns', format: 'flat', primary: false, higherIsBetter: true },

  armorPen: { key: 'armorPen', label: 'stat.armorPen', format: 'percent', primary: false, higherIsBetter: true },
  doubleStrike: {
    key: 'doubleStrike', label: 'stat.doubleStrike', format: 'percent', primary: false, higherIsBetter: true,
  },
  executeThreshold: {
    key: 'executeThreshold', label: 'stat.executeThreshold', format: 'percent', primary: false, higherIsBetter: true,
  },
  bossDamage: {
    key: 'bossDamage', label: 'stat.bossDamage', format: 'percent', primary: false, higherIsBetter: true,
  },
  cooldownReduction: {
    key: 'cooldownReduction', label: 'stat.cooldownReduction', format: 'percent', primary: false,
    higherIsBetter: true,
  },
  skillPower: {
    key: 'skillPower', label: 'stat.skillPower', format: 'percent', primary: false, higherIsBetter: true,
  },
  fireDamage: { key: 'fireDamage', label: 'stat.fireDamage', format: 'flat', primary: false, higherIsBetter: true },
  coldDamage: { key: 'coldDamage', label: 'stat.coldDamage', format: 'flat', primary: false, higherIsBetter: true },
  lightningDamage: {
    key: 'lightningDamage', label: 'stat.lightningDamage', format: 'flat', primary: false, higherIsBetter: true,
  },

  goldFind: { key: 'goldFind', label: 'stat.goldFind', format: 'percent', primary: false, higherIsBetter: true },
  magicFind: { key: 'magicFind', label: 'stat.magicFind', format: 'percent', primary: false, higherIsBetter: true },
  xpGain: { key: 'xpGain', label: 'stat.xpGain', format: 'percent', primary: false, higherIsBetter: true },
  petPower: { key: 'petPower', label: 'stat.petPower', format: 'percent', primary: false, higherIsBetter: true },
  dungeonYield: { key: 'dungeonYield', label: 'stat.dungeonYield', format: 'percent', primary: false, higherIsBetter: true },
  aetherGain: { key: 'aetherGain', label: 'stat.aetherGain', format: 'percent', primary: false, higherIsBetter: true },
};

export function emptyStats(): Stats {
  const out = {} as Stats;
  for (const key of STAT_KEYS) out[key] = 0;
  return out;
}

/** Adds `source` into `target` in place and returns it. */
export function addStats(target: Stats, source: Partial<Stats>): Stats {
  for (const key of STAT_KEYS) {
    const v = source[key];
    if (v) target[key] += v;
  }
  return target;
}

export function sumStats(...sources: Partial<Stats>[]): Stats {
  const out = emptyStats();
  for (const s of sources) addStats(out, s);
  return out;
}

/** Scales every entry, used for partial-strength buffs and set bonuses. */
export function scaleStats(source: Partial<Stats>, factor: number): Partial<Stats> {
  const out: Partial<Stats> = {};
  for (const key of STAT_KEYS) {
    const v = source[key];
    if (v) out[key] = v * factor;
  }
  return out;
}

/** Non-zero entries only, in declaration order - the order tooltips read best in. */
export function statEntries(stats: Partial<Stats>): [StatKey, number][] {
  const out: [StatKey, number][] = [];
  for (const key of STAT_KEYS) {
    const v = stats[key];
    if (v) out.push([key, v]);
  }
  return out;
}


/** Stats that read as a damage type on a tooltip, in display order. */
export const ELEMENTAL_KEYS = ['fireDamage', 'coldDamage', 'lightningDamage'] as const;
export type ElementalKey = (typeof ELEMENTAL_KEYS)[number];

/**
 * Which build a stat pushes toward. The character sheet uses this to name the
 * archetype a player has drifted into, which is most of what makes a build
 * feel like a decision rather than a pile of numbers.
 */
export const STAT_AFFINITY: Partial<Record<StatKey, 'fury' | 'precision' | 'arcana' | 'bulwark'>> = {
  attackSpeed: 'fury', doubleStrike: 'fury', lifesteal: 'fury', strength: 'fury', attack: 'fury',
  critChance: 'precision', critDamage: 'precision', armorPen: 'precision',
  executeThreshold: 'precision', agility: 'precision',
  spellPower: 'arcana', skillPower: 'arcana', cooldownReduction: 'arcana', intellect: 'arcana',
  fireDamage: 'arcana', coldDamage: 'arcana', lightningDamage: 'arcana',
  armor: 'bulwark', maxHp: 'bulwark', blockChance: 'bulwark', damageReduction: 'bulwark',
  thorns: 'bulwark', vitality: 'bulwark',
};
