/**
 * Translation.
 *
 * `t()` resolves a key against the active language and substitutes `{name}`
 * placeholders. A missing key returns the key itself rather than throwing or
 * rendering blank, so a translation gap shows up as visible text in a
 * screenshot instead of silently swallowing a whole panel.
 */

import { setDurationLabels } from '../core/format';
import type { Language } from '../game/state';
import { type TranslationKey, en } from './en';
import { tr } from './tr';

export type { TranslationKey };

const DICTIONARIES: Record<Language, Record<string, string>> = { en, tr };

export const LANGUAGE_NAMES: Record<Language, string> = {
  tr: 'Türkçe',
  en: 'English',
};

let active: Language = 'tr';

/** Unit letters for durations; the formatter is told rather than asked. */
const DURATION_LABELS: Record<Language, { d: string; h: string; m: string; s: string }> = {
  tr: { d: 'g', h: 's', m: 'd', s: 'sn' },
  en: { d: 'd', h: 'h', m: 'm', s: 's' },
};

export function setLanguage(lang: Language): void {
  if (!DICTIONARIES[lang]) return;
  active = lang;
  setDurationLabels(DURATION_LABELS[lang]);
  // The document language is not cosmetic here: CSS `text-transform:
  // uppercase` follows locale casing rules, so an English label uppercased
  // under lang="tr" renders "IN" as "İN". Keeping the attribute in step with
  // the active language also fixes hyphenation and screen-reader voice.
  if (typeof document !== 'undefined') document.documentElement.lang = lang;
}

export function getLanguage(): Language {
  return active;
}

/** Best guess at the player's language from the browser, defaulting to Turkish. */
export function detectLanguage(): Language {
  const nav = typeof navigator !== 'undefined' ? navigator.language ?? '' : '';
  return nav.toLowerCase().startsWith('en') ? 'en' : 'tr';
}

export type TParams = Record<string, string | number>;

export function t(key: TranslationKey, params?: TParams): string {
  const dict = DICTIONARIES[active] ?? en;
  const raw = dict[key] ?? (en as Record<string, string>)[key] ?? key;
  if (!params) return raw;
  return raw.replace(/\{(\w+)\}/g, (match, name: string) =>
    name in params ? String(params[name]) : match);
}

/** Resolves a key that was stored in data (item bases, affixes, zones…). */
export function tKey(key: string, params?: TParams): string {
  return t(key as TranslationKey, params);
}
