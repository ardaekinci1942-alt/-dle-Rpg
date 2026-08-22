/** Number, time and percentage formatting shared by every screen. */

const SUFFIXES = ['', 'K', 'M', 'B', 'T', 'Qa', 'Qi', 'Sx', 'Sp', 'Oc', 'No', 'Dc'];

/**
 * Compact number formatting for idle-scale values.
 *
 * Below 10k the exact figure still matters to the player (gold for a shop
 * item, damage against an early enemy), so it stays unabbreviated.
 */
export function fmt(value: number, decimals = 1): string {
  if (!Number.isFinite(value)) return '∞';
  const sign = value < 0 ? '-' : '';
  let n = Math.abs(value);
  if (n < 10000) {
    return sign + (n < 10 && !Number.isInteger(n) ? n.toFixed(decimals) : Math.floor(n).toString());
  }
  let tier = 0;
  while (n >= 1000 && tier < SUFFIXES.length - 1) {
    n /= 1000;
    tier++;
  }
  return `${sign}${n.toFixed(n < 10 ? decimals + 1 : decimals)}${SUFFIXES[tier]}`;
}

/** Signed variant, for affix lines like "+12 Strength". */
export function fmtSigned(value: number, decimals = 1): string {
  return (value >= 0 ? '+' : '') + fmt(value, decimals);
}

export function pct(value: number, decimals = 1): string {
  return `${(value * 100).toFixed(decimals)}%`;
}

/** Duration as a coarse human string: 2g 4s, 13d 20sn, 5sn. */
/**
 * Unit letters for durations, in the language the game is showing.
 *
 * Set from `setLanguage` rather than read from the dictionary here: this
 * module is the bottom of the dependency graph and importing translation into
 * it would point an arrow back up.
 */
export interface DurationLabels { d: string; h: string; m: string; s: string }

let durationLabels: DurationLabels = { d: 'g', h: 's', m: 'd', s: 'sn' };

export function setDurationLabels(labels: DurationLabels): void {
  durationLabels = labels;
}

export function fmtDuration(ms: number, labels: DurationLabels = durationLabels): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const d = Math.floor(total / 86400);
  const h = Math.floor((total % 86400) / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (d > 0) return `${d}${labels.d} ${h}${labels.h}`;
  if (h > 0) return `${h}${labels.h} ${m}${labels.m}`;
  if (m > 0) return `${m}${labels.m} ${s}${labels.s}`;
  return `${s}${labels.s}`;
}

/** mm:ss, for short cooldowns and buff timers. */
export function fmtClock(ms: number): string {
  const total = Math.max(0, Math.ceil(ms / 1000));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${s.toString().padStart(2, '0')}`;
}

export function clamp(value: number, min: number, max: number): number {
  return value < min ? min : value > max ? max : value;
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}
