/**
 * Balance guards.
 *
 * These are not unit tests of a formula; they run the real simulation and
 * assert that the *experience* holds up: an opening character makes progress,
 * a naked one still limps forward, gear matters more than levels alone, and no
 * zone becomes an unwinnable wall. A tuning change that breaks the feel of the
 * game fails here rather than in a player's hands.
 */

import { describe, expect, it } from 'vitest';

import { Rng } from '../src/core/rng';
import { Simulation, TICK_MS } from '../src/game/combat';
import { deriveStats, xpToNext } from '../src/game/character';
import { createState } from '../src/game/state';
import { rollItem } from '../src/game/loot';
import { makeUidFactory } from '../src/game/state';
import { ZONES } from '../src/data/zones';
import { RARITY } from '../src/data/items';

/** Runs `seconds` of simulation and returns the state plus the event log. */
function run(seconds: number, seed = 12345, setup?: (s: ReturnType<typeof createState>) => void) {
  const state = createState('en');
  setup?.(state);
  const sim = new Simulation(state, new Rng(seed));
  const events = sim.advance(seconds * 1000).events;
  return { state, sim, events };
}

describe('opening experience', () => {
  it('a fresh character kills things in the first minute', () => {
    const { state } = run(60);
    expect(state.progress.totalKills).toBeGreaterThan(3);
  });

  it('a fresh character reaches level 2 within five minutes', () => {
    const { state } = run(300);
    expect(state.hero.level).toBeGreaterThanOrEqual(2);
  });

  it('the first hour produces a real character, not a stalled one', () => {
    const { state } = run(3600);
    expect(state.hero.level).toBeGreaterThanOrEqual(8);
    expect(state.progress.stage).toBeGreaterThan(1);
    expect(state.gold).toBeGreaterThan(200);
    expect(state.lifetime.itemsFound).toBeGreaterThan(10);
  });

  it('bosses are fought, not skipped', () => {
    const { state } = run(1800);
    expect(state.progress.bossKills).toBeGreaterThan(0);
  });
});

describe('difficulty', () => {
  it('an unequipped character still progresses, just slowly', () => {
    const { state } = run(600);
    expect(state.progress.totalKills).toBeGreaterThan(20);
  });

  it('never wipes so hard it drops below the first stage', () => {
    const { state } = run(3600, 777);
    expect(state.progress.stage).toBeGreaterThanOrEqual(1);
  });

  it('deaths stay occasional rather than constant', () => {
    const { state } = run(3600);
    // A death costs 3s of downtime; more than one every 30s would mean the
    // character spends most of the run on the floor.
    expect(state.lifetime.deaths).toBeLessThan(3600 / 30);
  });
});

describe('power sources', () => {
  it('gear meaningfully outpaces the same character naked', () => {
    const naked = createState('en');
    naked.hero.level = 20;

    const geared = createState('en');
    geared.hero.level = 20;
    const ctx = { rng: new Rng(99), nextUid: makeUidFactory(geared) };
    geared.equipment.weapon = rollItem(ctx, { ilvl: 20, base: 'sword', rarity: 'epic' });
    geared.equipment.chest = rollItem(ctx, { ilvl: 20, base: 'chest', rarity: 'epic' });
    geared.equipment.helm = rollItem(ctx, { ilvl: 20, base: 'helm', rarity: 'rare' });

    const a = deriveStats(naked);
    const b = deriveStats(geared);
    expect(b.power).toBeGreaterThan(a.power * 1.5);
  });

  it('rarity tiers are strictly ordered in power', () => {
    const ctx = { rng: new Rng(5), nextUid: (() => { let n = 0; return () => `t${n++}`; })() };
    const scores = (['common', 'uncommon', 'rare', 'epic', 'legendary', 'mythic'] as const).map((rarity) => {
      const item = rollItem(ctx, { ilvl: 30, base: 'sword', rarity });
      return RARITY[rarity].power * item.ilvl;
    });
    for (let i = 1; i < scores.length; i++) {
      expect(scores[i]).toBeGreaterThan(scores[i - 1]);
    }
  });

  it('levelling curve stays monotonic and finite', () => {
    let previous = 0;
    for (let level = 1; level <= 200; level++) {
      const need = xpToNext(level);
      expect(Number.isFinite(need)).toBe(true);
      expect(need).toBeGreaterThan(previous);
      previous = need;
    }
  });
});

describe('every zone is beatable by a character who belongs there', () => {
  for (const zone of ZONES) {
    it(`${zone.id} yields kills at its level requirement with era-appropriate gear`, () => {
      const state = createState('en');
      state.hero.level = zone.levelReq + 4;
      state.progress.zone = zone.id;
      state.progress.stage = 1;
      state.hero.talentPoints = 0;

      // Kit the character out the way a player arriving here would be.
      const ctx = { rng: new Rng(2024), nextUid: makeUidFactory(state) };
      const ilvl = zone.baseLevel + 2;
      for (const [slot, base] of [
        ['weapon', 'sword'], ['offhand', 'shield'], ['helm', 'helm'], ['chest', 'chest'],
        ['gloves', 'gloves'], ['boots', 'boots'], ['ring1', 'ring'], ['ring2', 'ring'],
        ['amulet', 'amulet'],
      ] as const) {
        state.equipment[slot] = rollItem(ctx, { ilvl, base, rarity: 'rare' });
      }

      const sim = new Simulation(state, new Rng(31337));
      sim.advance(600 * 1000);

      expect(state.progress.totalKills).toBeGreaterThan(5);
      expect(state.lifetime.deaths).toBeLessThan(30);
    });
  }
});

describe('simulation integrity', () => {
  it('is deterministic for a given seed', () => {
    const a = run(300, 4242);
    const b = run(300, 4242);
    expect(a.state.progress.totalKills).toBe(b.state.progress.totalKills);
    expect(a.state.gold).toBe(b.state.gold);
    expect(a.state.hero.level).toBe(b.state.hero.level);
  });

  it('never produces NaN or negative core values', () => {
    const { state, sim } = run(1800, 8080);
    expect(Number.isFinite(state.gold)).toBe(true);
    expect(state.gold).toBeGreaterThanOrEqual(0);
    expect(state.hero.hp).toBeGreaterThanOrEqual(0);
    expect(Number.isFinite(sim.derived.attack)).toBe(true);
    expect(sim.derived.maxHp).toBeGreaterThan(0);
  });

  it('advances exactly one tick per TICK_MS', () => {
    const { sim } = run(0);
    const before = sim.state.playtimeMs;
    sim.advance(10 * TICK_MS);
    expect(sim.state.playtimeMs - before).toBe(10 * TICK_MS);
  });
});
