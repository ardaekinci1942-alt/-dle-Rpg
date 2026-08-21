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
  // rewards
  'goldFind',
  'magicFind',
  'xpGain',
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

  goldFind: { key: 'goldFind', label: 'stat.goldFind', format: 'percent', primary: false, higherIsBetter: true },
  magicFind: { key: 'magicFind', label: 'stat.magicFind', format: 'percent', primary: false, higherIsBetter: true },
  xpGain: { key: 'xpGain', label: 'stat.xpGain', format: 'percent', primary: false, higherIsBetter: true },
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
