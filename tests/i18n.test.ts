/**
 * Translation coverage.
 *
 * The game ships in two languages from day one, so a key added to one table
 * and forgotten in the other has to fail the build rather than surface as a
 * raw key in front of a player. This also checks that every id in the game's
 * data tables has a string to render with.
 */

import { describe, expect, it } from 'vitest';

import { en } from '../src/i18n/en';
import { tr } from '../src/i18n/tr';
import { setLanguage, t } from '../src/i18n';
import { ENEMIES } from '../src/data/enemies';
import { ZONES } from '../src/data/zones';
import { AFFIXES, EQUIP_SLOTS, ITEM_BASES, RARITIES } from '../src/data/items';
import { STAT_KEYS } from '../src/data/stats';
import { TALENTS } from '../src/data/skills';

const enKeys = Object.keys(en).sort();
const trKeys = Object.keys(tr).sort();

describe('the two tables agree', () => {
  it('Turkish defines every English key', () => {
    expect(trKeys.filter((k) => !enKeys.includes(k))).toEqual([]);
    expect(enKeys.filter((k) => !trKeys.includes(k))).toEqual([]);
  });

  it('no string is left empty', () => {
    for (const [key, value] of Object.entries(tr)) {
      expect(value.length, `tr.${key} is empty`).toBeGreaterThan(0);
    }
  });

  it('placeholders match between languages', () => {
    const holders = (s: string) => (s.match(/\{(\w+)\}/g) ?? []).sort().join(',');
    for (const key of enKeys) {
      expect(holders(tr[key as keyof typeof tr]), `placeholders differ for ${key}`)
        .toBe(holders((en as Record<string, string>)[key]));
    }
  });
});

describe('every data id has a string', () => {
  const has = (key: string) => enKeys.includes(key);

  it('enemies', () => {
    for (const e of ENEMIES) expect(has(e.label), `missing ${e.label}`).toBe(true);
  });
  it('zones', () => {
    for (const z of ZONES) expect(has(z.label), `missing ${z.label}`).toBe(true);
  });
  it('item bases', () => {
    for (const b of ITEM_BASES) expect(has(b.label), `missing ${b.label}`).toBe(true);
  });
  it('affixes', () => {
    for (const a of AFFIXES) expect(has(a.label), `missing ${a.label}`).toBe(true);
  });
  it('talents', () => {
    for (const talent of TALENTS) {
      expect(has(talent.label), `missing ${talent.label}`).toBe(true);
      expect(has(talent.description), `missing ${talent.description}`).toBe(true);
    }
  });
  it('stats, slots and rarities', () => {
    for (const key of STAT_KEYS) expect(has(`stat.${key}`), `missing stat.${key}`).toBe(true);
    for (const slot of EQUIP_SLOTS) expect(has(`slot.${slot}`), `missing slot.${slot}`).toBe(true);
    for (const rarity of RARITIES) expect(has(`rarity.${rarity}`), `missing rarity.${rarity}`).toBe(true);
  });
});

describe('t()', () => {
  it('substitutes named parameters', () => {
    setLanguage('en');
    expect(t('battle.stageOf', { stage: 3, total: 10 })).toBe('Stage 3 / 10');
  });

  it('switches language', () => {
    setLanguage('tr');
    expect(t('nav.shop')).toBe('Mağaza');
    setLanguage('en');
    expect(t('nav.shop')).toBe('Shop');
  });

  it('returns the key when a string is missing, rather than blank', () => {
    expect(t('nope.not.a.key' as never)).toBe('nope.not.a.key');
  });
});

describe('new content has strings', () => {
  const has = (key: string) => enKeys.includes(key);

  it('quests', async () => {
    const { QUEST_TEMPLATES } = await import('../src/data/quests');
    for (const q of QUEST_TEMPLATES) expect(has(q.label), `missing ${q.label}`).toBe(true);
  });

  it('forge upgrades', async () => {
    const { FORGE_UPGRADES } = await import('../src/data/upgrades');
    for (const u of FORGE_UPGRADES) {
      expect(has(u.label), `missing ${u.label}`).toBe(true);
      expect(has(u.description), `missing ${u.description}`).toBe(true);
    }
  });

  it('every story beat, including the prologue and epilogue', async () => {
    const { CHAPTERS, EPILOGUE, PROLOGUE } = await import('../src/data/story');
    for (const beat of [PROLOGUE, ...CHAPTERS, EPILOGUE]) {
      expect(has(beat.title), `missing ${beat.title}`).toBe(true);
      expect(has(beat.body), `missing ${beat.body}`).toBe(true);
      expect(has(beat.objective), `missing ${beat.objective}`).toBe(true);
    }
  });

  it('a chapter exists for every zone, so no zone is unexplained', async () => {
    const { BEAT_BY_ZONE } = await import('../src/data/story');
    for (const zone of ZONES) {
      expect(BEAT_BY_ZONE[zone.id], `${zone.id} has no chapter`).toBeDefined();
    }
  });

  it('sets and uniques', async () => {
    const { SETS, UNIQUES } = await import('../src/data/items');
    for (const s of SETS) expect(has(s.label), `missing ${s.label}`).toBe(true);
    for (const u of UNIQUES) {
      expect(has(u.label), `missing ${u.label}`).toBe(true);
      expect(has(u.flavor), `missing ${u.flavor}`).toBe(true);
    }
  });
});
