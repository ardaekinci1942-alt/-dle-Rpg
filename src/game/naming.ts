/**
 * Item names.
 *
 * A name is composed at display time from the item's structured data rather
 * than stored on the item, so the same save renders "Zalim Kılıç" or "Cruel
 * Sword" depending on the language, and a renamed affix updates every item
 * that already exists.
 *
 * The rule is the usual ARPG one: the strongest prefix goes in front, the
 * strongest suffix goes behind, and everything else shows only in the
 * tooltip's stat list.
 */

import { AFFIX_BY_ID, BASE_BY_ID, type Item, RARITY, affixValue, tierFor } from '../data/items';
import { STAT_META } from '../data/stats';
import { tKey } from '../i18n';

/** The affix contributing the most, per kind. */
function dominant(item: Item, kind: 'prefix' | 'suffix') {
  let best: { id: string; weight: number } | null = null;
  for (const rolled of item.affixes) {
    const def = AFFIX_BY_ID[rolled.id];
    if (!def || def.kind !== kind) continue;
    // Compare affixes on how much of their own range they rolled, not raw
    // magnitude - a 90%-rolled crit affix should out-name a 20%-rolled flat
    // damage one even though the damage number is larger.
    const weight = rolled.roll;
    if (!best || weight > best.weight) best = { id: def.label, weight };
  }
  return best;
}

export function itemName(item: Item): string {
  const base = BASE_BY_ID[item.base];
  if (!base) return tKey('bag.title');

  const baseName = tKey(base.label);
  const prefix = dominant(item, 'prefix');
  const suffix = dominant(item, 'suffix');

  const parts: string[] = [];
  if (prefix) parts.push(tKey(prefix.id));
  // The material sits between the affix and the base - "Cruel Quantum Sword" -
  // so the ladder is visible at a glance without pushing the affix, which is
  // what the player actually chose, off the front of the name.
  else parts.push(tKey(tierFor(item.ilvl).label));
  parts.push(baseName);
  if (suffix) parts.push(tKey(suffix.id));
  return parts.join(' ');
}

/** The material band an item falls in, for the tint on its card. */
export function itemTier(item: Item) {
  return tierFor(item.ilvl);
}

export function rarityName(item: Item): string {
  return tKey(`rarity.${item.rarity}`);
}

export function rarityColor(item: Item): string {
  return RARITY[item.rarity].color;
}

/** One tooltip line per affix, already formatted for the active language. */
export interface AffixLine {
  label: string;
  value: string;
  /** 0..1, how well this affix rolled; the UI shows it as a small bar. */
  quality: number;
}

export function affixLines(item: Item): AffixLine[] {
  const lines: AffixLine[] = [];
  for (const rolled of item.affixes) {
    const def = AFFIX_BY_ID[rolled.id];
    if (!def) continue;
    const value = affixValue(rolled, item.ilvl);
    const meta = STAT_META[def.stat];
    lines.push({
      label: tKey(meta.label),
      value: meta.format === 'percent'
        ? `+${(value * 100).toFixed(1)}%`
        : `+${Math.round(value).toLocaleString()}`,
      quality: rolled.roll,
    });
  }
  return lines;
}
