/**
 * Long-run integrity.
 *
 * Idle games are played for days at a stretch, so the failures that matter are
 * the ones that only appear after hours of unattended simulation. Every case
 * here locks down a bug that a 24-hour arc actually produced during
 * development: exponential XP income against a polynomial level threshold
 * (runaway to level 9,000 and Infinity), an unbounded stage ladder (enemy and
 * item levels escalating together until float64 overflowed), and auto-equip
 * pushing displaced gear into the bag without checking its cap.
 */

import { describe, expect, it } from 'vitest';

import { Rng } from '../src/core/rng';
import { Simulation } from '../src/game/combat';
import { MAX_LEVEL } from '../src/game/character';
import { INVENTORY_CAP, createState, migrate } from '../src/game/state';
import { FINAL_ZONE, ZONES, powerCurve } from '../src/data/zones';

/** Twelve hours of unattended play, which is the offline cap. */
function longRun(hours = 12, seed = 20260821) {
  const state = createState('en');
  const sim = new Simulation(state, new Rng(seed));
  for (let i = 0; i < hours; i++) sim.advance(3600 * 1000);
  return { state, sim };
}

describe('a twelve-hour unattended run', () => {
  const { state, sim } = longRun();

  it('keeps every number finite', () => {
    expect(Number.isFinite(state.gold)).toBe(true);
    expect(Number.isFinite(state.hero.xp)).toBe(true);
    expect(Number.isFinite(sim.derived.attack)).toBe(true);
    expect(Number.isFinite(sim.derived.maxHp)).toBe(true);
    expect(Number.isFinite(sim.derived.power)).toBe(true);
  });

  it('does not let levels run away', () => {
    expect(state.hero.level).toBeLessThanOrEqual(MAX_LEVEL);
    // Twelve hours should be a strong character, not a five-digit one.
    expect(state.hero.level).toBeLessThan(400);
    expect(state.hero.level).toBeGreaterThan(30);
  });

  it('keeps the stage ladder inside the zone it belongs to', () => {
    const zone = ZONES.find((z) => z.id === state.progress.zone)!;
    expect(state.progress.stage).toBeLessThanOrEqual(zone.stages);
    expect(state.progress.stage).toBeGreaterThanOrEqual(1);
  });

  it('never exceeds the inventory cap', () => {
    expect(state.inventory.length).toBeLessThanOrEqual(INVENTORY_CAP);
  });

  it('gets deep into the authored road without hitting a wall', () => {
    // Twelve hours no longer finishes the story - there are fourteen authored
    // zones now, not eight - but it must still be most of the way there. A
    // run that parks in an early zone is a wall, and a wall is the failure
    // this case exists to catch.
    const reached = ZONES.findIndex((z) => z.id === state.progress.highestZone);
    expect(reached).toBeGreaterThanOrEqual(ZONES.length - 2);
  });

  it('still gains kills at the end rather than stalling', () => {
    const before = state.progress.totalKills;
    sim.advance(120 * 1000);
    expect(state.progress.totalKills).toBeGreaterThan(before);
  });
});

describe('a full unattended run', () => {
  // The story has to be reachable by playing, not only in principle. Twenty
  // hours is the budget: long enough that the road is a road, short enough
  // that finishing it is a thing a player actually does.
  const { state } = longRun(20);

  it('finishes the authored content', () => {
    expect(state.progress.highestZone).toBe(FINAL_ZONE.id);
  });

  it('leaves every number finite at the end of it', () => {
    expect(Number.isFinite(state.gold)).toBe(true);
    expect(Number.isFinite(state.hero.xp)).toBe(true);
    expect(state.hero.level).toBeLessThanOrEqual(MAX_LEVEL);
  });
});

describe('numeric guards', () => {
  it('powerCurve stays finite for absurd inputs', () => {
    for (const n of [1, 100, 500, 5_000, 1e6, Infinity]) {
      expect(Number.isFinite(powerCurve(n))).toBe(true);
    }
  });

  it('powerCurve is monotonic up to its clamp', () => {
    let previous = 0;
    for (let n = 1; n <= 500; n++) {
      const value = powerCurve(n);
      expect(value).toBeGreaterThan(previous);
      previous = value;
    }
  });
});

describe('travel', () => {
  it('refuses zones the character has not earned', () => {
    const state = createState('en');
    const sim = new Simulation(state, new Rng(1));
    expect(sim.travelTo(FINAL_ZONE.id)).toBe(false);
    expect(state.progress.zone).toBe(ZONES[0].id);
  });

  it('accepts a zone once the level requirement is met', () => {
    const state = createState('en');
    state.hero.level = ZONES[2].levelReq;
    const sim = new Simulation(state, new Rng(1));
    expect(sim.travelTo(ZONES[2].id)).toBe(true);
    expect(state.progress.zone).toBe(ZONES[2].id);
    expect(state.progress.stage).toBe(1);
  });
});

describe('save compatibility', () => {
  it('loads an item written before bases had rolled stat bands', () => {
    // Exactly the shape a pre-rolls build wrote: no `rolls` key at all.
    const legacy = {
      version: 1, seed: 1, rngState: 1, itemCounter: 2,
      createdAt: 0, lastSeen: Date.now(), playtimeMs: 0,
      hero: { name: 'X', level: 20, xp: 0, hp: 0, talentPoints: 0, talents: {} },
      equipment: {
        weapon: { uid: 'a', base: 'sword', rarity: 'rare', ilvl: 20, affixes: [{ id: 'cruel', roll: 0.5 }] },
      },
      inventory: [{ uid: 'b', base: 'chest', rarity: 'epic', ilvl: 18, affixes: [] }],
      gold: 100, shards: 0,
      progress: { zone: 'meadows', stage: 1, kills: 0, bossActive: false,
                  highestZone: 'meadows', highestStage: 1, totalKills: 0, bossKills: 0, farming: false },
      shop: { stock: [], refreshAt: 0, rerolls: 0, potions: {} },
      settings: { lang: 'tr' }, lifetime: {}, ascension: { count: 0, points: 0, bonuses: {} },
    };

    const state = migrate(legacy);
    expect(state).not.toBeNull();
    expect(state!.equipment.weapon?.rolls).toBeDefined();

    // The real assertion: it has to survive a tick, which is where the old
    // shape used to throw on every stat lookup.
    const sim = new Simulation(state!, new Rng(1));
    expect(() => sim.advance(5000)).not.toThrow();
    expect(Number.isFinite(sim.derived.attack)).toBe(true);
  });

  it('drops an item whose base no longer exists rather than crashing', () => {
    const state = migrate({
      version: 1, seed: 1, rngState: 1,
      hero: { name: 'X', level: 5, xp: 0, hp: 0, talentPoints: 0, talents: {} },
      equipment: {}, inventory: [{ uid: 'x', base: 'retired_thing', rarity: 'rare', ilvl: 5, affixes: [] }],
      gold: 0, shards: 0, progress: {}, shop: {}, settings: {}, lifetime: {},
      ascension: { count: 0, points: 0, bonuses: {} },
    });
    expect(state).not.toBeNull();
    const sim = new Simulation(state!, new Rng(1));
    expect(() => sim.advance(2000)).not.toThrow();
  });
});
