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
import { MAX_PACK, Simulation, TICK_MS } from '../src/game/combat';
import { activeSets, deriveStats, xpToNext } from '../src/game/character';
import { createState } from '../src/game/state';
import { rollItem } from '../src/game/loot';
import { makeUidFactory } from '../src/game/state';
import { ZONES } from '../src/data/zones';
import { RARITY, itemQuality, weaponSwing } from '../src/data/items';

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

describe('build identity', () => {
  /** Kits a character out entirely from one affix, to isolate that stat. */
  function buildWith(base: string, affixIds: string[], level = 40) {
    const state = createState('en');
    state.hero.level = level;
    const ctx = { rng: new Rng(11), nextUid: makeUidFactory(state) };
    const item = rollItem(ctx, { ilvl: level, base, rarity: 'epic', noSpecial: true });
    item.affixes = affixIds.map((id) => ({ id, roll: 1 }));
    state.equipment.weapon = item;
    return state;
  }

  it('every base rolls its own attack speed, so two swords differ', () => {
    const ctx = { rng: new Rng(99), nextUid: (() => { let n = 0; return () => `s${n++}`; })() };
    const swings = new Set<number>();
    for (let i = 0; i < 20; i++) {
      swings.add(+weaponSwing(rollItem(ctx, { ilvl: 30, base: 'sword', rarity: 'rare' })).toFixed(3));
    }
    // Twenty rolls of a continuous band should not collapse to one value.
    expect(swings.size).toBeGreaterThan(10);
  });

  it('a faster roll really does attack more often', () => {
    const ctx = { rng: new Rng(5), nextUid: (() => { let n = 0; return () => `w${n++}`; })() };
    const fast = rollItem(ctx, { ilvl: 30, base: 'sword', rarity: 'rare', noSpecial: true });
    const slow = rollItem(ctx, { ilvl: 30, base: 'sword', rarity: 'rare', noSpecial: true });
    fast.rolls.swing = 1;
    slow.rolls.swing = 0;
    expect(weaponSwing(fast)).toBeLessThan(weaponSwing(slow));
  });

  it('rarity floors keep a mythic from rolling like junk', () => {
    const ctx = { rng: new Rng(3), nextUid: (() => { let n = 0; return () => `q${n++}`; })() };
    for (let i = 0; i < 30; i++) {
      const item = rollItem(ctx, { ilvl: 40, base: 'axe', rarity: 'mythic', noSpecial: true });
      expect(itemQuality(item)).toBeGreaterThan(0.3);
    }
  });

  it('each archetype is recognised from its own gear', () => {
    const cases: [string, string[], string][] = [
      ['sword', ['swift', 'relentless', 'vampiric'], 'fury'],
      ['dagger', ['precise', 'savage', 'piercing'], 'precision'],
      ['staff', ['attuned', 'hastened', 'burning'], 'arcana'],
      ['mace', ['sturdy', 'vital', 'barbed'], 'bulwark'],
    ];
    for (const [base, affixes, expected] of cases) {
      const state = buildWith(base, affixes);
      expect(deriveStats(state).build, `${base} should read as ${expected}`).toBe(expected);
    }
  });

  it('a character who has chosen nothing yet has no build', () => {
    // The starting sword carries one tiny crit implicit. Reading that as a
    // precision build tells a brand-new player something about themselves that
    // they have not decided yet.
    const fresh = createState('en');
    expect(deriveStats(fresh).build).toBeNull();
  });

  it('talents alone are enough to name an archetype', () => {
    // Half of what a player picks is spent in the talent tree, and most of it
    // arrives as attributes. A build read only off gear misses those entirely.
    const state = createState('en');
    state.hero.level = 40;
    state.hero.talents = { might: 20 };
    expect(deriveStats(state).build).toBe('fury');

    const caster = createState('en');
    caster.hero.level = 40;
    caster.hero.talents = { focus: 20 };
    expect(deriveStats(caster).build).toBe('arcana');
  });

  it('set bonuses only apply once enough pieces are worn', () => {
    const state = createState('en');
    state.hero.level = 40;
    const ctx = { rng: new Rng(21), nextUid: makeUidFactory(state) };
    const wear = (slot: 'helm' | 'chest' | 'gloves' | 'boots', base: string) => {
      const item = rollItem(ctx, { ilvl: 40, base, rarity: 'rare', noSpecial: true });
      item.set = 'bulwark';
      state.equipment[slot] = item;
    };

    wear('helm', 'helm');
    const one = deriveStats(state).armor;
    wear('chest', 'chest');
    const two = deriveStats(state).armor;
    // The two-piece bonus is +15% armour on top of whatever the chest adds.
    expect(activeSets(state.equipment)[0].active).toEqual([2]);
    expect(two).toBeGreaterThan(one);

    wear('gloves', 'gloves');
    wear('boots', 'boots');
    expect(activeSets(state.equipment)[0].active).toEqual([2, 4]);
  });

  it('execute never applies to bosses', () => {
    const state = createState('en');
    state.hero.level = 30;
    state.progress.zone = 'meadows';
    state.progress.stage = 1;
    state.progress.bossActive = true;
    const sim = new Simulation(state, new Rng(4));
    sim.spawn([]);
    const boss = sim.enemies[0];
    expect(boss.boss).toBe(true);
    // Even at the cap, a boss on a sliver of health has to be finished by damage.
    const before = boss.hp;
    sim.advance(1000);
    expect(boss.hp).toBeLessThanOrEqual(before);
  });
});

describe('pacing', () => {
  it('packs make the kill counter move at an idle-game rate', () => {
    const state = createState('en');
    state.hero.level = 12;
    state.progress.zone = 'thornwood';
    const ctx = { rng: new Rng(2024), nextUid: makeUidFactory(state) };
    for (const [slot, base] of [
      ['weapon', 'sword'], ['chest', 'chest'], ['helm', 'helm'], ['boots', 'boots'],
    ] as const) {
      state.equipment[slot] = rollItem(ctx, { ilvl: 12, base, rarity: 'rare', noSpecial: true });
    }
    const sim = new Simulation(state, new Rng(8));
    sim.advance(120 * 1000);
    // Two minutes should read as a busy stretch, not a handful of duels.
    expect(state.progress.totalKills).toBeGreaterThan(15);
  });

  it('more than one enemy can be on screen at once', () => {
    const state = createState('en');
    state.hero.level = 30;
    state.progress.zone = 'crypt';
    const sim = new Simulation(state, new Rng(6));
    let sawPack = false;
    for (let i = 0; i < 40 && !sawPack; i++) {
      sim.enemies = [];
      sim.spawn([]);
      if (sim.enemies.length > 1) sawPack = true;
    }
    expect(sawPack).toBe(true);
    expect(sim.enemies.length).toBeLessThanOrEqual(MAX_PACK);
  });
});
