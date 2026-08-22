/**
 * Item bases, rarity tiers, the affix pool, set bonuses and uniques.
 *
 * An item on a save file is only ever its structured description -
 * `{base, rarity, ilvl, rolls, affixes, set?, unique?}` - and everything it
 * shows (stats, name, quality) is derived. That keeps saves small, lets a
 * balance patch retune every item that already exists, and lets one item
 * render its name in any language.
 *
 * Two sources of randomness stack on every drop:
 *
 *   1. **Base rolls.** A base declares a *range* for each stat it grants,
 *      including a weapon's swing time. Two swords of the same rarity and item
 *      level are not the same sword: one may swing faster and hit softer. The
 *      rolled fractions are stored, so quality is inspectable and comparable.
 *   2. **Affixes.** Which modifiers appear, and how high each one rolled
 *      inside its own range.
 */

import { STAT_META, type StatKey, type Stats } from './stats';
import { plusMultiplier } from './upgrades';
import { powerCurve } from './zones';

/** Inclusive [min, max] band a rolled value is drawn from. */
export type Range = readonly [number, number];

// --------------------------------------------------------------------------
// slots
// --------------------------------------------------------------------------
export const EQUIP_SLOTS = [
  'weapon', 'offhand', 'helm', 'chest', 'gloves', 'boots', 'ring1', 'ring2', 'amulet',
] as const;
export type EquipSlot = (typeof EQUIP_SLOTS)[number];

export type BaseSlot = 'weapon' | 'offhand' | 'helm' | 'chest' | 'gloves' | 'boots' | 'ring' | 'amulet';

export function slotAccepts(slot: EquipSlot, baseSlot: BaseSlot): boolean {
  if (slot === 'ring1' || slot === 'ring2') return baseSlot === 'ring';
  return slot === baseSlot;
}

// --------------------------------------------------------------------------
// tiers
// --------------------------------------------------------------------------
/**
 * The material an item is made of, read off its item level.
 *
 * Purely a name: the tier grants nothing the item level did not already grant,
 * because a multiplier on top of the power curve would be a second growth
 * curve, and this codebase has exactly one. What it buys is legibility - at
 * level four thousand "Kuantum" says something that "ilvl 4213" does not, and
 * a ladder of named materials is what makes a drop at the far end of the game
 * still feel like it came from somewhere.
 */
export interface TierDef {
  id: string;
  label: string;
  /** Item level this tier starts at. */
  from: number;
  color: string;
}

export const TIERS: TierDef[] = [
  { id: 'crude',      label: 'tier.crude',      from: 1,    color: '#a0a8b4' },
  { id: 'iron',       label: 'tier.iron',       from: 20,   color: '#8d99ad' },
  { id: 'steel',      label: 'tier.steel',      from: 55,   color: '#7fa8c8' },
  { id: 'silver',     label: 'tier.silver',     from: 110,  color: '#b9c8dd' },
  { id: 'runic',      label: 'tier.runic',      from: 200,  color: '#6fc9b8' },
  { id: 'aetheric',   label: 'tier.aetheric',   from: 380,  color: '#4fd8c6' },
  { id: 'void',       label: 'tier.void',       from: 700,  color: '#9b6ef0' },
  { id: 'starforged', label: 'tier.starforged', from: 1300, color: '#f0a13a' },
  { id: 'quantum',    label: 'tier.quantum',    from: 2400, color: '#5ecbff' },
  { id: 'primordial', label: 'tier.primordial', from: 4200, color: '#ff6fa8' },
  { id: 'eternal',    label: 'tier.eternal',    from: 7000, color: '#ffe27a' },
];

/** The tier an item level falls into. Always returns one; the first covers 1+. */
export function tierFor(ilvl: number): TierDef {
  let found = TIERS[0];
  for (const tier of TIERS) if (ilvl >= tier.from) found = tier;
  return found;
}

// --------------------------------------------------------------------------
// rarity
// --------------------------------------------------------------------------
export const RARITIES = ['common', 'uncommon', 'rare', 'epic', 'legendary', 'mythic'] as const;
export type Rarity = (typeof RARITIES)[number];

export interface RarityDef {
  id: Rarity;
  color: string;
  affixes: number;
  /** Multiplier on the base's rolled implicit stats. */
  power: number;
  weight: number;
  value: number;
  /** Rolls are drawn at least this high, so a mythic never feels like junk. */
  rollFloor: number;
}

export const RARITY: Record<Rarity, RarityDef> = {
  common: { id: 'common', color: '#9aa4b2', affixes: 1, power: 1.0, weight: 1000, value: 1, rollFloor: 0 },
  uncommon: { id: 'uncommon', color: '#5fd17a', affixes: 2, power: 1.25, weight: 420, value: 2.2, rollFloor: 0.05 },
  rare: { id: 'rare', color: '#4aa3f0', affixes: 3, power: 1.6, weight: 150, value: 5, rollFloor: 0.12 },
  epic: { id: 'epic', color: '#b06ef2', affixes: 4, power: 2.1, weight: 42, value: 12, rollFloor: 0.22 },
  legendary: { id: 'legendary', color: '#f0a13a', affixes: 5, power: 2.9, weight: 9, value: 32, rollFloor: 0.34 },
  mythic: { id: 'mythic', color: '#ff4d6d', affixes: 6, power: 4.2, weight: 1.2, value: 90, rollFloor: 0.48 },
};

export const RARITY_INDEX: Record<Rarity, number> = RARITIES.reduce(
  (acc, r, i) => ((acc[r] = i), acc),
  {} as Record<Rarity, number>,
);

// --------------------------------------------------------------------------
// bases
// --------------------------------------------------------------------------
export type WeaponArt = 'sword' | 'axe' | 'mace' | 'dagger' | 'spear' | 'bow' | 'staff';
export type BuildTag = 'fury' | 'precision' | 'arcana' | 'bulwark';

export interface ItemBase {
  id: string;
  slot: BaseSlot;
  icon: string;
  label: string;
  /** Stat bands, rolled per item. The low end is a real item, not a penalty. */
  implicit: Partial<Record<StatKey, Range>>;
  /** Weapons: the band its seconds-per-swing is drawn from. */
  swing?: Range;
  art?: WeaponArt;
  /** The build this base leans toward; shown as a hint on the tooltip. */
  affinity?: BuildTag;
}

export const ITEM_BASES: ItemBase[] = [
  // -- weapons -----------------------------------------------------------
  // Bands overlap between bases on purpose: a fast-rolled axe can out-swing a
  // slow-rolled sword, so the base is a starting point rather than a verdict.
  { id: 'sword', slot: 'weapon', icon: 'sword', label: 'base.sword', art: 'sword', affinity: 'fury',
    swing: [1.25, 1.65], implicit: { attack: [2.7, 3.7], critChance: [0.00032, 0.00072] } },
  { id: 'axe', slot: 'weapon', icon: 'axe', label: 'base.axe', art: 'axe', affinity: 'fury',
    swing: [1.75, 2.30], implicit: { attack: [4.0, 5.4], critDamage: [0.0020, 0.0045] } },
  { id: 'mace', slot: 'weapon', icon: 'mace', label: 'base.mace', art: 'mace', affinity: 'bulwark',
    swing: [1.95, 2.45], implicit: { attack: [3.6, 4.8], armorPen: [0.0008, 0.0020] } },
  { id: 'dagger', slot: 'weapon', icon: 'dagger', label: 'base.dagger', art: 'dagger', affinity: 'precision',
    swing: [0.72, 1.05], implicit: { attack: [1.5, 2.3], critChance: [0.00052, 0.00096] } },
  { id: 'spear', slot: 'weapon', icon: 'spear', label: 'base.spear', art: 'spear', affinity: 'precision',
    swing: [1.45, 1.90], implicit: { attack: [3.1, 4.2], armorPen: [0.0006, 0.0016] } },
  { id: 'bow', slot: 'weapon', icon: 'bow', label: 'base.bow', art: 'bow', affinity: 'precision',
    swing: [1.05, 1.50], implicit: { attack: [2.3, 3.3], doubleStrike: [0.00040, 0.00090] } },
  { id: 'staff', slot: 'weapon', icon: 'staff', label: 'base.staff', art: 'staff', affinity: 'arcana',
    swing: [1.55, 2.05], implicit: { attack: [1.9, 2.9], spellPower: [3.6, 5.2], skillPower: [0.0010, 0.0027] } },

  // -- offhand -----------------------------------------------------------
  { id: 'shield', slot: 'offhand', icon: 'shield', label: 'base.shield', affinity: 'bulwark',
    implicit: { armor: [2.8, 4.0], blockChance: [0.00053, 0.00100], maxHp: [6, 10] } },
  { id: 'orb', slot: 'offhand', icon: 'orb', label: 'base.orb', affinity: 'arcana',
    implicit: { spellPower: [2.6, 3.8], intellect: [0.6, 1.2], cooldownReduction: [0.00067, 0.00167] } },
  { id: 'tome', slot: 'offhand', icon: 'tome', label: 'base.tome', affinity: 'arcana',
    implicit: { spellPower: [1.7, 2.7], skillPower: [0.00133, 0.00300], xpGain: [0.0015, 0.0030] } },

  // -- armour ------------------------------------------------------------
  { id: 'helm', slot: 'helm', icon: 'helm', label: 'base.helm',
    implicit: { armor: [1.7, 2.6], maxHp: [4, 8] } },
  { id: 'chest', slot: 'chest', icon: 'chest', label: 'base.chest', affinity: 'bulwark',
    implicit: { armor: [2.8, 4.1], maxHp: [8, 14] } },
  { id: 'gloves', slot: 'gloves', icon: 'gloves', label: 'base.gloves', affinity: 'fury',
    implicit: { armor: [1.0, 1.7], attackSpeed: [0.00053, 0.00107] } },
  { id: 'boots', slot: 'boots', icon: 'boots', label: 'base.boots',
    implicit: { armor: [1.1, 1.8], dodge: [0.00040, 0.00087] } },

  // -- jewellery ---------------------------------------------------------
  { id: 'ring', slot: 'ring', icon: 'ring', label: 'base.ring',
    implicit: { critChance: [0.00033, 0.00067], goldFind: [0.0015, 0.0040] } },
  { id: 'amulet', slot: 'amulet', icon: 'amulet', label: 'base.amulet',
    implicit: { maxHp: [5, 10], magicFind: [0.0015, 0.0040] } },
];

export const BASE_BY_ID: Record<string, ItemBase> = Object.fromEntries(
  ITEM_BASES.map((b) => [b.id, b]),
);

export const WEAPON_BASES = ITEM_BASES.filter((b) => b.slot === 'weapon');

// --------------------------------------------------------------------------
// affixes
// --------------------------------------------------------------------------
export type AffixKind = 'prefix' | 'suffix';

export interface AffixDef {
  id: string;
  kind: AffixKind;
  stat: StatKey;
  label: string;
  perLevel: number;
  flat: number;
  slots?: BaseSlot[];
  weight: number;
  minIlvl?: number;
  /** Which build this affix serves, for the sheet's archetype readout. */
  build?: BuildTag;
}

export const AFFIXES: AffixDef[] = [
  // -- prefixes: raw offence ---------------------------------------------
  { id: 'cruel', kind: 'prefix', stat: 'attack', label: 'affix.cruel', perLevel: 1.9, flat: 2, weight: 100 },
  { id: 'honed', kind: 'prefix', stat: 'attackPct', label: 'affix.honed', perLevel: 0.0022, flat: 0.02, weight: 70 },
  { id: 'arcane', kind: 'prefix', stat: 'spellPower', label: 'affix.arcane', perLevel: 2.1, flat: 2, weight: 70,
    build: 'arcana' },

  // -- prefixes: fury ----------------------------------------------------
  { id: 'swift', kind: 'prefix', stat: 'attackSpeed', label: 'affix.swift', perLevel: 0.0016, flat: 0.015,
    weight: 55, minIlvl: 4, build: 'fury' },
  { id: 'relentless', kind: 'prefix', stat: 'doubleStrike', label: 'affix.relentless', perLevel: 0.0013,
    flat: 0.012, weight: 34, minIlvl: 10, build: 'fury' },
  { id: 'vampiric', kind: 'prefix', stat: 'lifesteal', label: 'affix.vampiric', perLevel: 0.0010, flat: 0.008,
    weight: 32, minIlvl: 8, build: 'fury' },

  // -- prefixes: precision ------------------------------------------------
  { id: 'precise', kind: 'prefix', stat: 'critChance', label: 'affix.precise', perLevel: 0.0014, flat: 0.012,
    weight: 55, minIlvl: 3, build: 'precision' },
  { id: 'savage', kind: 'prefix', stat: 'critDamage', label: 'affix.savage', perLevel: 0.006, flat: 0.06,
    weight: 58, minIlvl: 4, build: 'precision' },
  { id: 'piercing', kind: 'prefix', stat: 'armorPen', label: 'affix.piercing', perLevel: 0.0016, flat: 0.014,
    weight: 38, minIlvl: 9, build: 'precision' },
  { id: 'merciless', kind: 'prefix', stat: 'executeThreshold', label: 'affix.merciless', perLevel: 0.0007,
    flat: 0.006, weight: 22, minIlvl: 14, build: 'precision' },

  // -- prefixes: arcana ---------------------------------------------------
  { id: 'attuned', kind: 'prefix', stat: 'skillPower', label: 'affix.attuned', perLevel: 0.0022, flat: 0.02,
    weight: 40, minIlvl: 8, build: 'arcana' },
  { id: 'hastened', kind: 'prefix', stat: 'cooldownReduction', label: 'affix.hastened', perLevel: 0.0012,
    flat: 0.010, weight: 30, minIlvl: 11, build: 'arcana' },
  { id: 'burning', kind: 'prefix', stat: 'fireDamage', label: 'affix.burning', perLevel: 1.6, flat: 2,
    weight: 42, minIlvl: 5, build: 'arcana' },
  { id: 'freezing', kind: 'prefix', stat: 'coldDamage', label: 'affix.freezing', perLevel: 1.5, flat: 2,
    weight: 42, minIlvl: 5, build: 'arcana' },
  { id: 'shocking', kind: 'prefix', stat: 'lightningDamage', label: 'affix.shocking', perLevel: 1.7, flat: 2,
    weight: 42, minIlvl: 5, build: 'arcana' },

  // -- prefixes: bulwark --------------------------------------------------
  { id: 'sturdy', kind: 'prefix', stat: 'armor', label: 'affix.sturdy', perLevel: 2.2, flat: 3, weight: 100,
    build: 'bulwark' },
  { id: 'plated', kind: 'prefix', stat: 'armorPct', label: 'affix.plated', perLevel: 0.0024, flat: 0.02,
    weight: 52, slots: ['helm', 'chest', 'gloves', 'boots', 'offhand'], build: 'bulwark' },
  { id: 'vital', kind: 'prefix', stat: 'maxHp', label: 'affix.vital', perLevel: 7.5, flat: 12, weight: 100,
    build: 'bulwark' },
  { id: 'stalwart', kind: 'prefix', stat: 'maxHpPct', label: 'affix.stalwart', perLevel: 0.0022, flat: 0.02,
    weight: 44, minIlvl: 8, build: 'bulwark' },
  { id: 'warded', kind: 'prefix', stat: 'damageReduction', label: 'affix.warded', perLevel: 0.0009, flat: 0.008,
    weight: 24, minIlvl: 12, build: 'bulwark' },
  { id: 'barbed', kind: 'prefix', stat: 'thorns', label: 'affix.barbed', perLevel: 1.8, flat: 3, weight: 30,
    minIlvl: 7, build: 'bulwark' },

  // -- suffixes: attributes ----------------------------------------------
  { id: 'of_the_bear', kind: 'suffix', stat: 'strength', label: 'affix.ofTheBear', perLevel: 1.05, flat: 2,
    weight: 100 },
  { id: 'of_the_fox', kind: 'suffix', stat: 'agility', label: 'affix.ofTheFox', perLevel: 1.05, flat: 2,
    weight: 100 },
  { id: 'of_the_ox', kind: 'suffix', stat: 'vitality', label: 'affix.ofTheOx', perLevel: 1.05, flat: 2,
    weight: 100 },
  { id: 'of_the_owl', kind: 'suffix', stat: 'intellect', label: 'affix.ofTheOwl', perLevel: 1.05, flat: 2,
    weight: 100 },

  // -- suffixes: utility --------------------------------------------------
  { id: 'of_evasion', kind: 'suffix', stat: 'dodge', label: 'affix.ofEvasion', perLevel: 0.0012, flat: 0.01,
    weight: 45, slots: ['boots', 'gloves', 'ring', 'amulet', 'helm'] },
  { id: 'of_warding', kind: 'suffix', stat: 'blockChance', label: 'affix.ofWarding', perLevel: 0.0013, flat: 0.01,
    weight: 35, slots: ['offhand', 'gloves', 'chest'], build: 'bulwark' },
  { id: 'of_mending', kind: 'suffix', stat: 'hpRegen', label: 'affix.ofMending', perLevel: 0.9, flat: 1.5,
    weight: 55 },
  { id: 'of_slaying', kind: 'suffix', stat: 'bossDamage', label: 'affix.ofSlaying', perLevel: 0.0026, flat: 0.025,
    weight: 30, minIlvl: 10 },
  { id: 'of_greed', kind: 'suffix', stat: 'goldFind', label: 'affix.ofGreed', perLevel: 0.0032, flat: 0.03,
    weight: 50 },
  { id: 'of_fortune', kind: 'suffix', stat: 'magicFind', label: 'affix.ofFortune', perLevel: 0.0026, flat: 0.025,
    weight: 38, minIlvl: 5 },
  { id: 'of_learning', kind: 'suffix', stat: 'xpGain', label: 'affix.ofLearning', perLevel: 0.0028, flat: 0.025,
    weight: 42 },

  // -- the long tail ------------------------------------------------------
  // Rarer than the staples and deliberately lopsided: each one is worth
  // building around rather than worth having. A drop pool where every roll is
  // a small version of the same three stats is a pool where no drop is news.
  { id: 'brutal', kind: 'prefix', stat: 'critDamage', label: 'affix.brutal', perLevel: 0.011, flat: 0.10,
    weight: 26 },
  { id: 'frenzied', kind: 'prefix', stat: 'attackSpeed', label: 'affix.frenzied', perLevel: 0.0026, flat: 0.022,
    weight: 22, slots: ['weapon', 'gloves', 'boots'] },
  { id: 'ravenous', kind: 'prefix', stat: 'lifesteal', label: 'affix.ravenous', perLevel: 0.0017, flat: 0.013,
    weight: 18, slots: ['weapon', 'ring', 'amulet'] },
  { id: 'sundering', kind: 'prefix', stat: 'armorPen', label: 'affix.sundering', perLevel: 0.0027, flat: 0.022,
    weight: 20, slots: ['weapon', 'gloves'] },
  { id: 'tempestuous', kind: 'prefix', stat: 'doubleStrike', label: 'affix.tempestuous', perLevel: 0.0022,
    flat: 0.016, weight: 14, slots: ['weapon', 'gloves', 'ring'] },
  { id: 'adamant', kind: 'prefix', stat: 'damageReduction', label: 'affix.adamant', perLevel: 0.0015,
    flat: 0.013, weight: 20, slots: ['chest', 'helm', 'offhand', 'boots'] },
  { id: 'of_the_titan', kind: 'suffix', stat: 'maxHpPct', label: 'affix.ofTheTitan', perLevel: 0.0034,
    flat: 0.030, weight: 26 },
  { id: 'of_ruin', kind: 'suffix', stat: 'attackPct', label: 'affix.ofRuin', perLevel: 0.0032, flat: 0.028,
    weight: 26 },
  { id: 'of_the_hoard', kind: 'suffix', stat: 'goldFind', label: 'affix.ofTheHoard', perLevel: 0.0048,
    flat: 0.042, weight: 20 },
  { id: 'of_the_pack', kind: 'suffix', stat: 'petPower', label: 'affix.ofThePack', perLevel: 0.0040,
    flat: 0.035, weight: 16, slots: ['amulet', 'ring', 'boots'] },
  { id: 'of_delving', kind: 'suffix', stat: 'dungeonYield', label: 'affix.ofDelving', perLevel: 0.0034,
    flat: 0.030, weight: 14, slots: ['amulet', 'ring', 'helm'] },
  { id: 'of_the_adept', kind: 'suffix', stat: 'skillPower', label: 'affix.ofTheAdept', perLevel: 0.0038,
    flat: 0.032, weight: 22, slots: ['offhand', 'amulet', 'helm', 'ring'] },
];

export const AFFIX_BY_ID: Record<string, AffixDef> = Object.fromEntries(AFFIXES.map((a) => [a.id, a]));

// --------------------------------------------------------------------------
// sets
// --------------------------------------------------------------------------
/**
 * Set bonuses are the loudest build signal in the game: they ask the player to
 * give up individually better pieces for a shape, which is the decision that
 * makes a build a build.
 */
export interface SetDef {
  id: string;
  label: string;
  build: BuildTag;
  /** Slots a piece of this set can drop in. */
  slots: BaseSlot[];
  /** Bonus at 2, 4 and 6 pieces. Values scale with the wearer's level. */
  tiers: { pieces: number; stats: Partial<Record<StatKey, number>> }[];
}

export const SETS: SetDef[] = [
  {
    id: 'bloodsworn', label: 'set.bloodsworn', build: 'fury',
    slots: ['helm', 'chest', 'gloves', 'boots', 'ring', 'amulet'],
    tiers: [
      { pieces: 2, stats: { attackSpeed: 0.10, lifesteal: 0.02 } },
      { pieces: 4, stats: { doubleStrike: 0.12, attackPct: 0.15 } },
      { pieces: 6, stats: { lifesteal: 0.06, attackSpeed: 0.20, doubleStrike: 0.15 } },
    ],
  },
  {
    id: 'silent_arrow', label: 'set.silentArrow', build: 'precision',
    slots: ['helm', 'chest', 'gloves', 'boots', 'ring', 'amulet'],
    tiers: [
      { pieces: 2, stats: { critChance: 0.06, armorPen: 0.06 } },
      { pieces: 4, stats: { critDamage: 0.40, executeThreshold: 0.04 } },
      { pieces: 6, stats: { critChance: 0.12, critDamage: 0.70, executeThreshold: 0.06 } },
    ],
  },
  {
    id: 'starsage', label: 'set.starsage', build: 'arcana',
    slots: ['helm', 'chest', 'gloves', 'boots', 'ring', 'amulet'],
    tiers: [
      { pieces: 2, stats: { cooldownReduction: 0.10, skillPower: 0.15 } },
      { pieces: 4, stats: { skillPower: 0.30, fireDamage: 0, intellect: 0 } },
      { pieces: 6, stats: { cooldownReduction: 0.22, skillPower: 0.55 } },
    ],
  },
  {
    id: 'bulwark', label: 'set.bulwark', build: 'bulwark',
    slots: ['helm', 'chest', 'gloves', 'boots', 'ring', 'amulet'],
    tiers: [
      { pieces: 2, stats: { armorPct: 0.15, maxHpPct: 0.10 } },
      { pieces: 4, stats: { damageReduction: 0.08, blockChance: 0.10 } },
      { pieces: 6, stats: { damageReduction: 0.14, armorPct: 0.35, maxHpPct: 0.25 } },
    ],
  },

  // -- the second shelf ---------------------------------------------------
  // Four more, each pointed at a system rather than at an archetype. A set
  // that makes your dungeons pay better is a different kind of goal from a
  // set that makes your crits bigger, and having both is what stops the
  // wardrobe being four flavours of the same decision.
  {
    id: 'emberclad', label: 'set.emberclad', build: 'arcana',
    slots: ['helm', 'chest', 'gloves', 'boots', 'ring', 'amulet'],
    tiers: [
      { pieces: 2, stats: { fireDamage: 0, skillPower: 0.10 } },
      { pieces: 4, stats: { fireDamage: 0, attackPct: 0.16, critDamage: 0.30 } },
      { pieces: 6, stats: { skillPower: 0.35, attackPct: 0.30, critDamage: 0.60 } },
    ],
  },
  {
    id: 'houndmaster', label: 'set.houndmaster', build: 'fury',
    slots: ['helm', 'chest', 'gloves', 'boots', 'ring', 'amulet'],
    tiers: [
      { pieces: 2, stats: { petPower: 0.18 } },
      { pieces: 4, stats: { petPower: 0.35, attackSpeed: 0.10 } },
      { pieces: 6, stats: { petPower: 0.80, attackSpeed: 0.18, doubleStrike: 0.10 } },
    ],
  },
  {
    id: 'gravedigger', label: 'set.gravedigger', build: 'bulwark',
    slots: ['helm', 'chest', 'gloves', 'boots', 'ring', 'amulet'],
    tiers: [
      { pieces: 2, stats: { dungeonYield: 0.15, maxHpPct: 0.08 } },
      { pieces: 4, stats: { dungeonYield: 0.30, bossDamage: 0.20 } },
      { pieces: 6, stats: { dungeonYield: 0.65, bossDamage: 0.45, damageReduction: 0.10 } },
    ],
  },
  {
    id: 'goldenhand', label: 'set.goldenhand', build: 'precision',
    slots: ['helm', 'chest', 'gloves', 'boots', 'ring', 'amulet'],
    tiers: [
      { pieces: 2, stats: { goldFind: 0.25, magicFind: 0.15 } },
      { pieces: 4, stats: { goldFind: 0.55, magicFind: 0.35, xpGain: 0.20 } },
      { pieces: 6, stats: { goldFind: 1.20, magicFind: 0.70, xpGain: 0.45 } },
    ],
  },
];

export const SET_BY_ID: Record<string, SetDef> = Object.fromEntries(SETS.map((s) => [s.id, s]));

// --------------------------------------------------------------------------
// uniques
// --------------------------------------------------------------------------
/**
 * Named items with a signature modifier. Only legendary and mythic drops can
 * become one, and each carries a trade-off rather than a flat upgrade, so
 * finding one is a decision and not just a bigger number.
 */
export interface UniqueDef {
  id: string;
  label: string;
  flavor: string;
  base: string;
  build?: BuildTag;
  /** Applied on top of the rolled item. Negative entries are the cost. */
  stats: Partial<Record<StatKey, number>>;
  /** Multiplies the base's rolled implicit stats. Below 1 is a real drawback. */
  implicitMult?: number;
}

export const UNIQUES: UniqueDef[] = [
  { id: 'widowfang', label: 'unique.widowfang', flavor: 'unique.widowfang.flavor', base: 'dagger',
    build: 'precision', stats: { critChance: 0.18, armorPen: 0.20, maxHpPct: -0.15 } },
  { id: 'sunderer', label: 'unique.sunderer', flavor: 'unique.sunderer.flavor', base: 'axe',
    build: 'fury', stats: { critDamage: 1.2, attackSpeed: -0.15, attackPct: 0.30 } },
  { id: 'stormcaller', label: 'unique.stormcaller', flavor: 'unique.stormcaller.flavor', base: 'staff',
    build: 'arcana', stats: { lightningDamage: 0, skillPower: 0.45, cooldownReduction: 0.15 } },
  { id: 'heartpiercer', label: 'unique.heartpiercer', flavor: 'unique.heartpiercer.flavor', base: 'bow',
    build: 'precision', stats: { doubleStrike: 0.25, executeThreshold: 0.08, armor: 0 } },
  { id: 'gravewarden', label: 'unique.gravewarden', flavor: 'unique.gravewarden.flavor', base: 'shield',
    build: 'bulwark', stats: { thorns: 0, blockChance: 0.20, damageReduction: 0.10, attackSpeed: -0.10 } },
  { id: 'bloodpact', label: 'unique.bloodpact', flavor: 'unique.bloodpact.flavor', base: 'amulet',
    build: 'fury', stats: { lifesteal: 0.12, attackPct: 0.25, hpRegen: 0 }, implicitMult: 0.6 },
  { id: 'aethercrown', label: 'unique.aethercrown', flavor: 'unique.aethercrown.flavor', base: 'helm',
    build: 'arcana', stats: { skillPower: 0.35, cooldownReduction: 0.18, maxHpPct: -0.10 } },
  { id: 'kingsgreed', label: 'unique.kingsgreed', flavor: 'unique.kingsgreed.flavor', base: 'ring',
    stats: { goldFind: 1.2, magicFind: 0.8, attackPct: -0.10 } },
];

export const UNIQUE_BY_ID: Record<string, UniqueDef> = Object.fromEntries(UNIQUES.map((u) => [u.id, u]));

// --------------------------------------------------------------------------
// the item itself
// --------------------------------------------------------------------------
export interface RolledAffix {
  id: string;
  /** 0..1 position inside the affix's range; 1.0 is a perfect roll. */
  roll: number;
}

export interface Item {
  uid: string;
  base: string;
  rarity: Rarity;
  ilvl: number;
  /** 0..1 per implicit stat, plus `swing` for weapons. */
  rolls: Record<string, number>;
  affixes: RolledAffix[];
  set?: string;
  unique?: string;
  /** Smithy enhancement level; multiplies everything the item grants. */
  plus?: number;
  locked?: boolean;
}

/** How an item level converts into stat magnitude for a given stat. */
export function ilvlScale(stat: StatKey, ilvl: number): number {
  return STAT_META[stat].format === 'percent' ? ilvl : powerCurve(ilvl);
}

function lerp(range: Range, t: number): number {
  return range[0] + (range[1] - range[0]) * Math.max(0, Math.min(1, t));
}

/** Seconds per swing for a weapon, after its own roll. Lower is faster. */
export function weaponSwing(item: Item | null): number {
  if (!item) return 2.0;
  const base = BASE_BY_ID[item.base];
  if (!base?.swing) return 2.0;
  // The roll runs fast-to-slow so a high roll is always the good one, which is
  // what lets a single quality percentage describe the whole item.
  return lerp([base.swing[1], base.swing[0]], item.rolls.swing ?? 0.5);
}

export function affixValue(affix: RolledAffix, ilvl: number): number {
  const def = AFFIX_BY_ID[affix.id];
  if (!def) return 0;
  return def.flat + def.perLevel * ilvlScale(def.stat, ilvl) * affix.roll;
}

/** Full stat contribution of an item: rolled implicits, affixes and unique. */
export function itemStats(item: Item): Partial<Stats> {
  const base = BASE_BY_ID[item.base];
  const out: Partial<Stats> = {};
  if (!base) return out;

  // Enhancement scales the finished item rather than any one source, so a +10
  // is worth the same fraction on a plain base as on a perfectly rolled one.
  const plus = plusMultiplier(item.plus ?? 0);

  const power = RARITY[item.rarity].power;
  const unique = item.unique ? UNIQUE_BY_ID[item.unique] : undefined;
  const implicitMult = unique?.implicitMult ?? 1;

  for (const [key, range] of Object.entries(base.implicit) as [StatKey, Range][]) {
    const roll = item.rolls[key] ?? 0.5;
    // Rarity multiplies *flat* power only. A percentage has a hard ceiling, so
    // multiplying it as well means a single high-rarity base hands out most of
    // the cap for free and the affixes that are supposed to define a build
    // stop mattering.
    const tier = STAT_META[key].format === 'percent' ? 1 : power;
    out[key] = (out[key] ?? 0) + lerp(range, roll) * ilvlScale(key, item.ilvl) * tier * implicitMult;
  }
  for (const affix of item.affixes) {
    const def = AFFIX_BY_ID[affix.id];
    if (!def) continue;
    out[def.stat] = (out[def.stat] ?? 0) + affixValue(affix, item.ilvl);
  }
  if (unique) {
    for (const [key, value] of Object.entries(unique.stats) as [StatKey, number][]) {
      // A zero entry means "scale this one with the item", which is how a
      // unique grants flat damage without being written per item level.
      const amount = value === 0 ? ilvlScale(key, item.ilvl) * 1.6 : value;
      out[key] = (out[key] ?? 0) + amount;
    }
  }

  if (plus !== 1) {
    for (const key of Object.keys(out) as StatKey[]) out[key] = (out[key] ?? 0) * plus;
  }
  return out;
}

/**
 * How well an item rolled, 0..1, across its implicits and affixes.
 *
 * Shown on the tooltip as a percentage. It is what makes two identical-looking
 * epics comparable at a glance, and what makes a 97% roll feel like a find.
 */
export function itemQuality(item: Item): number {
  const base = BASE_BY_ID[item.base];
  const values: number[] = [];
  if (base) {
    for (const key of Object.keys(base.implicit)) values.push(item.rolls[key] ?? 0.5);
    if (base.swing) values.push(item.rolls.swing ?? 0.5);
  }
  for (const affix of item.affixes) values.push(affix.roll);
  if (!values.length) return 0.5;
  return values.reduce((a, b) => a + b, 0) / values.length;
}

/** Which build an item leans toward, from its base, affixes and set. */
export function itemBuild(item: Item): BuildTag | null {
  const tally: Partial<Record<BuildTag, number>> = {};
  const base = BASE_BY_ID[item.base];
  if (base?.affinity) tally[base.affinity] = (tally[base.affinity] ?? 0) + 1;
  if (item.set) {
    const set = SET_BY_ID[item.set];
    if (set) tally[set.build] = (tally[set.build] ?? 0) + 3;
  }
  if (item.unique) {
    const unique = UNIQUE_BY_ID[item.unique];
    if (unique?.build) tally[unique.build] = (tally[unique.build] ?? 0) + 2;
  }
  for (const affix of item.affixes) {
    const build = AFFIX_BY_ID[affix.id]?.build;
    if (build) tally[build] = (tally[build] ?? 0) + 1;
  }
  let best: BuildTag | null = null;
  let bestCount = 1;
  for (const [tag, count] of Object.entries(tally) as [BuildTag, number][]) {
    if (count > bestCount) {
      best = tag;
      bestCount = count;
    }
  }
  return best;
}

/** Rough single-number power estimate, for sorting and upgrade arrows. */
export function itemScore(item: Item): number {
  const stats = itemStats(item);
  const weights: Partial<Record<StatKey, number>> = {
    attack: 3, spellPower: 2.4, armor: 1.4, maxHp: 0.35, hpRegen: 1.2, thorns: 0.8,
    fireDamage: 2.6, coldDamage: 2.6, lightningDamage: 2.6,
    strength: 2.4, agility: 2.4, vitality: 2.2, intellect: 2.2,
    attackPct: 320, armorPct: 160, maxHpPct: 200, critChance: 420, critDamage: 190,
    attackSpeed: 460, lifesteal: 380, dodge: 340, blockChance: 260, damageReduction: 700,
    armorPen: 300, doubleStrike: 420, executeThreshold: 900, bossDamage: 120,
    cooldownReduction: 400, skillPower: 260,
    goldFind: 90, magicFind: 130, xpGain: 110,
  };
  let score = 0;
  for (const [key, value] of Object.entries(stats) as [StatKey, number][]) {
    score += value * (weights[key] ?? 1);
  }
  // A weapon's damage arrives per swing, so a fast one is worth more than its
  // raw attack number suggests.
  const base = BASE_BY_ID[item.base];
  if (base?.swing) score *= 1.6 / weaponSwing(item);
  return Math.round(score);
}

export function sellValue(item: Item): number {
  const scale = Math.pow(powerCurve(item.ilvl), 0.72);
  const bonus = (item.set ? 1.4 : 1) * (item.unique ? 2.2 : 1)
    * (1 + (item.plus ?? 0) * 0.2);
  return Math.max(1, Math.round(
    scale * 6 * RARITY[item.rarity].value * (1 + item.affixes.length * 0.12) * bonus));
}

export function buyValue(item: Item): number {
  return Math.round(sellValue(item) * 6.5);
}
