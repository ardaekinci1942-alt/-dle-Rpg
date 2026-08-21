/**
 * Item bases, rarity tiers and the affix pool.
 *
 * An item on a save file is only ever `{ base, rarity, ilvl, affixes[] }` -
 * its stats and its name are both derived. That keeps saves small, lets a
 * balance patch retune every existing item, and lets one item render its name
 * in any language.
 */

import { STAT_META, type StatKey, type Stats } from './stats';
import { powerCurve } from './zones';

// --------------------------------------------------------------------------
// slots
// --------------------------------------------------------------------------
export const EQUIP_SLOTS = [
  'weapon', 'offhand', 'helm', 'chest', 'gloves', 'boots', 'ring1', 'ring2', 'amulet',
] as const;
export type EquipSlot = (typeof EQUIP_SLOTS)[number];

/** The slot family a base belongs to; ring1/ring2 both accept `ring`. */
export type BaseSlot = 'weapon' | 'offhand' | 'helm' | 'chest' | 'gloves' | 'boots' | 'ring' | 'amulet';

export function slotAccepts(slot: EquipSlot, baseSlot: BaseSlot): boolean {
  if (slot === 'ring1' || slot === 'ring2') return baseSlot === 'ring';
  return slot === baseSlot;
}

// --------------------------------------------------------------------------
// rarity
// --------------------------------------------------------------------------
export const RARITIES = ['common', 'uncommon', 'rare', 'epic', 'legendary', 'mythic'] as const;
export type Rarity = (typeof RARITIES)[number];

export interface RarityDef {
  id: Rarity;
  color: string;
  /** How many affixes roll on the item. */
  affixes: number;
  /** Multiplier applied to the base's implicit stats. */
  power: number;
  /** Base drop weight before magic find. */
  weight: number;
  /** Sale price multiplier. */
  value: number;
}

export const RARITY: Record<Rarity, RarityDef> = {
  common: { id: 'common', color: '#9aa4b2', affixes: 1, power: 1.0, weight: 1000, value: 1 },
  uncommon: { id: 'uncommon', color: '#5fd17a', affixes: 2, power: 1.25, weight: 420, value: 2.2 },
  rare: { id: 'rare', color: '#4aa3f0', affixes: 3, power: 1.6, weight: 150, value: 5 },
  epic: { id: 'epic', color: '#b06ef2', affixes: 4, power: 2.1, weight: 42, value: 12 },
  legendary: { id: 'legendary', color: '#f0a13a', affixes: 5, power: 2.9, weight: 9, value: 32 },
  mythic: { id: 'mythic', color: '#ff4d6d', affixes: 6, power: 4.2, weight: 1.2, value: 90 },
};

export const RARITY_INDEX: Record<Rarity, number> = RARITIES.reduce(
  (acc, r, i) => ((acc[r] = i), acc),
  {} as Record<Rarity, number>,
);

// --------------------------------------------------------------------------
// bases
// --------------------------------------------------------------------------
/** Which held-weapon sprite the hero draws when this base is equipped. */
export type WeaponArt = 'sword' | 'axe' | 'mace' | 'dagger' | 'spear' | 'bow' | 'staff';

export interface ItemBase {
  id: string;
  slot: BaseSlot;
  /** Filename in public/assets/icons, without extension. */
  icon: string;
  /** i18n key for the base's name. */
  label: string;
  /** Stats granted per item level, before the rarity multiplier. */
  implicit: Partial<Record<StatKey, number>>;
  /** Weapons only: seconds between swings before attack speed is applied. */
  swing?: number;
  art?: WeaponArt;
  /** Which primary attribute the base scales best with, shown as a hint. */
  affinity?: 'strength' | 'agility' | 'intellect';
  /** Bases only drop once the player has reached this zone index. */
  minZone?: number;
}

export const ITEM_BASES: ItemBase[] = [
  // -- weapons -----------------------------------------------------------
  { id: 'sword', slot: 'weapon', icon: 'sword', label: 'base.sword', art: 'sword', affinity: 'strength',
    swing: 1.5, implicit: { attack: 3.2, critChance: 0.0012 } },
  { id: 'axe', slot: 'weapon', icon: 'axe', label: 'base.axe', art: 'axe', affinity: 'strength',
    swing: 2.0, implicit: { attack: 4.6, critDamage: 0.006 } },
  { id: 'mace', slot: 'weapon', icon: 'mace', label: 'base.mace', art: 'mace', affinity: 'strength',
    swing: 2.2, implicit: { attack: 4.2, armor: 1.4 } },
  { id: 'dagger', slot: 'weapon', icon: 'dagger', label: 'base.dagger', art: 'dagger', affinity: 'agility',
    swing: 0.9, implicit: { attack: 1.9, critChance: 0.0035 } },
  { id: 'spear', slot: 'weapon', icon: 'spear', label: 'base.spear', art: 'spear', affinity: 'agility',
    swing: 1.7, implicit: { attack: 3.6, dodge: 0.0012 } },
  { id: 'bow', slot: 'weapon', icon: 'bow', label: 'base.bow', art: 'bow', affinity: 'agility',
    swing: 1.3, implicit: { attack: 2.8, attackSpeed: 0.004 } },
  { id: 'staff', slot: 'weapon', icon: 'staff', label: 'base.staff', art: 'staff', affinity: 'intellect',
    swing: 1.8, implicit: { attack: 2.4, spellPower: 4.4 } },

  // -- offhand -----------------------------------------------------------
  { id: 'shield', slot: 'offhand', icon: 'shield', label: 'base.shield',
    implicit: { armor: 3.4, blockChance: 0.0022, maxHp: 8 } },
  { id: 'orb', slot: 'offhand', icon: 'orb', label: 'base.orb', affinity: 'intellect',
    implicit: { spellPower: 3.2, intellect: 0.9 } },
  { id: 'tome', slot: 'offhand', icon: 'tome', label: 'base.tome', affinity: 'intellect',
    implicit: { spellPower: 2.2, xpGain: 0.004 } },

  // -- armour ------------------------------------------------------------
  { id: 'helm', slot: 'helm', icon: 'helm', label: 'base.helm', implicit: { armor: 2.1, maxHp: 6 } },
  { id: 'chest', slot: 'chest', icon: 'chest', label: 'base.chest', implicit: { armor: 3.4, maxHp: 11 } },
  { id: 'gloves', slot: 'gloves', icon: 'gloves', label: 'base.gloves',
    implicit: { armor: 1.3, attackSpeed: 0.0022 } },
  { id: 'boots', slot: 'boots', icon: 'boots', label: 'base.boots',
    implicit: { armor: 1.4, dodge: 0.0018 } },

  // -- jewellery ---------------------------------------------------------
  { id: 'ring', slot: 'ring', icon: 'ring', label: 'base.ring', implicit: { critChance: 0.0014, goldFind: 0.005 } },
  { id: 'amulet', slot: 'amulet', icon: 'amulet', label: 'base.amulet',
    implicit: { maxHp: 8, magicFind: 0.005 } },
];

export const BASE_BY_ID: Record<string, ItemBase> = Object.fromEntries(
  ITEM_BASES.map((b) => [b.id, b]),
);

// --------------------------------------------------------------------------
// affixes
// --------------------------------------------------------------------------
export type AffixKind = 'prefix' | 'suffix';

export interface AffixDef {
  id: string;
  kind: AffixKind;
  stat: StatKey;
  /** i18n key for the word inserted into the item's name. */
  label: string;
  /** Value per item level at roll = 1.0. Rolls scale linearly with ilvl. */
  perLevel: number;
  /** Floor so that a level-1 item still reads as meaningful. */
  flat: number;
  /** Which base slots this affix may appear on. Empty means any. */
  slots?: BaseSlot[];
  weight: number;
  /** Affixes above the player's current tier are simply never rolled. */
  minIlvl?: number;
}

export const AFFIXES: AffixDef[] = [
  // -- prefixes: offence -------------------------------------------------
  { id: 'cruel', kind: 'prefix', stat: 'attack', label: 'affix.cruel', perLevel: 1.9, flat: 2, weight: 100 },
  { id: 'honed', kind: 'prefix', stat: 'attackPct', label: 'affix.honed', perLevel: 0.0022, flat: 0.02, weight: 70 },
  { id: 'savage', kind: 'prefix', stat: 'critDamage', label: 'affix.savage', perLevel: 0.006, flat: 0.06, weight: 60,
    minIlvl: 5 },
  { id: 'precise', kind: 'prefix', stat: 'critChance', label: 'affix.precise', perLevel: 0.0014, flat: 0.012,
    weight: 55, minIlvl: 4 },
  { id: 'swift', kind: 'prefix', stat: 'attackSpeed', label: 'affix.swift', perLevel: 0.0016, flat: 0.015,
    weight: 50, minIlvl: 6 },
  { id: 'arcane', kind: 'prefix', stat: 'spellPower', label: 'affix.arcane', perLevel: 2.1, flat: 2, weight: 70 },

  // -- prefixes: defence -------------------------------------------------
  { id: 'sturdy', kind: 'prefix', stat: 'armor', label: 'affix.sturdy', perLevel: 2.2, flat: 3, weight: 100 },
  { id: 'plated', kind: 'prefix', stat: 'armorPct', label: 'affix.plated', perLevel: 0.0024, flat: 0.02,
    weight: 55, slots: ['helm', 'chest', 'gloves', 'boots', 'offhand'] },
  { id: 'vital', kind: 'prefix', stat: 'maxHp', label: 'affix.vital', perLevel: 7.5, flat: 12, weight: 100 },
  { id: 'stalwart', kind: 'prefix', stat: 'maxHpPct', label: 'affix.stalwart', perLevel: 0.0022, flat: 0.02,
    weight: 45, minIlvl: 8 },
  { id: 'warded', kind: 'prefix', stat: 'damageReduction', label: 'affix.warded', perLevel: 0.0009, flat: 0.008,
    weight: 26, minIlvl: 12 },

  // -- suffixes: attributes ----------------------------------------------
  { id: 'of_the_bear', kind: 'suffix', stat: 'strength', label: 'affix.ofTheBear', perLevel: 1.05, flat: 2,
    weight: 100 },
  { id: 'of_the_fox', kind: 'suffix', stat: 'agility', label: 'affix.ofTheFox', perLevel: 1.05, flat: 2, weight: 100 },
  { id: 'of_the_ox', kind: 'suffix', stat: 'vitality', label: 'affix.ofTheOx', perLevel: 1.05, flat: 2, weight: 100 },
  { id: 'of_the_owl', kind: 'suffix', stat: 'intellect', label: 'affix.ofTheOwl', perLevel: 1.05, flat: 2,
    weight: 100 },

  // -- suffixes: utility -------------------------------------------------
  { id: 'of_leeching', kind: 'suffix', stat: 'lifesteal', label: 'affix.ofLeeching', perLevel: 0.0011, flat: 0.008,
    weight: 40, minIlvl: 7 },
  { id: 'of_evasion', kind: 'suffix', stat: 'dodge', label: 'affix.ofEvasion', perLevel: 0.0012, flat: 0.01,
    weight: 45, slots: ['boots', 'gloves', 'ring', 'amulet', 'helm'] },
  { id: 'of_warding', kind: 'suffix', stat: 'blockChance', label: 'affix.ofWarding', perLevel: 0.0013, flat: 0.01,
    weight: 35, slots: ['offhand', 'gloves', 'chest'] },
  { id: 'of_mending', kind: 'suffix', stat: 'hpRegen', label: 'affix.ofMending', perLevel: 0.9, flat: 1.5,
    weight: 55 },
  { id: 'of_greed', kind: 'suffix', stat: 'goldFind', label: 'affix.ofGreed', perLevel: 0.0032, flat: 0.03,
    weight: 50 },
  { id: 'of_fortune', kind: 'suffix', stat: 'magicFind', label: 'affix.ofFortune', perLevel: 0.0026, flat: 0.025,
    weight: 38, minIlvl: 5 },
  { id: 'of_learning', kind: 'suffix', stat: 'xpGain', label: 'affix.ofLearning', perLevel: 0.0028, flat: 0.025,
    weight: 42 },
];

export const AFFIX_BY_ID: Record<string, AffixDef> = Object.fromEntries(AFFIXES.map((a) => [a.id, a]));

// --------------------------------------------------------------------------
// the item itself
// --------------------------------------------------------------------------
export interface RolledAffix {
  id: string;
  /** 0..1 position inside the affix's range; 1.0 is a perfect roll. */
  roll: number;
}

export interface Item {
  /** Unique within a save; also seeds any per-item randomness. */
  uid: string;
  base: string;
  rarity: Rarity;
  ilvl: number;
  affixes: RolledAffix[];
  /** Set when the player marks an item so bulk-sell skips it. */
  locked?: boolean;
}

/**
 * How much an item level is worth for a given stat.
 *
 * Flat stats (damage, armour, hit points, attributes) follow the global power
 * curve so they keep pace with enemies. Percentage stats scale linearly, so a
 * level-200 ring gives a large but still sane crit chance rather than 4000%.
 */
export function ilvlScale(stat: StatKey, ilvl: number): number {
  return STAT_META[stat].format === 'percent' ? ilvl : powerCurve(ilvl);
}

/** Value of one rolled affix on a given item. */
export function affixValue(affix: RolledAffix, ilvl: number): number {
  const def = AFFIX_BY_ID[affix.id];
  if (!def) return 0;
  // A roll of 0 still gives the floor; a roll of 1 gives floor + full scaling.
  return def.flat + def.perLevel * ilvlScale(def.stat, ilvl) * affix.roll;
}

/** Full stat contribution of an item: base implicits plus every affix. */
export function itemStats(item: Item): Partial<Stats> {
  const base = BASE_BY_ID[item.base];
  const out: Partial<Stats> = {};
  if (!base) return out;

  const power = RARITY[item.rarity].power;
  for (const [key, perLevel] of Object.entries(base.implicit) as [StatKey, number][]) {
    out[key] = (out[key] ?? 0) + perLevel * ilvlScale(key, item.ilvl) * power;
  }
  for (const affix of item.affixes) {
    const def = AFFIX_BY_ID[affix.id];
    if (!def) continue;
    out[def.stat] = (out[def.stat] ?? 0) + affixValue(affix, item.ilvl);
  }
  return out;
}

/** Rough single-number power estimate, used for sorting and upgrade arrows. */
export function itemScore(item: Item): number {
  const stats = itemStats(item);
  const weights: Partial<Record<StatKey, number>> = {
    attack: 3, spellPower: 2.4, armor: 1.4, maxHp: 0.35, hpRegen: 1.2,
    strength: 2.4, agility: 2.4, vitality: 2.2, intellect: 2.2,
    attackPct: 320, armorPct: 160, maxHpPct: 200, critChance: 420, critDamage: 190,
    attackSpeed: 460, lifesteal: 380, dodge: 340, blockChance: 260, damageReduction: 700,
    goldFind: 90, magicFind: 130, xpGain: 110,
  };
  let score = 0;
  for (const [key, value] of Object.entries(stats) as [StatKey, number][]) {
    score += value * (weights[key] ?? 1);
  }
  return Math.round(score);
}

/** Gold the vendor pays for an item. */
export function sellValue(item: Item): number {
  // Priced off the curve so a deep-zone item is worth deep-zone gold, but
  // damped so vendor income never outruns the shop's prices.
  const scale = Math.pow(powerCurve(item.ilvl), 0.72);
  return Math.max(1, Math.round(scale * 6 * RARITY[item.rarity].value * (1 + item.affixes.length * 0.12)));
}

/** Gold the shop charges. Deliberately far above the sell price. */
export function buyValue(item: Item): number {
  return Math.round(sellValue(item) * 6.5);
}
