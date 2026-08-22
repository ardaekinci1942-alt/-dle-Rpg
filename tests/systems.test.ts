/**
 * Research, companions and dungeons.
 *
 * These three run on their own clocks and their own currencies, which is
 * exactly the shape of thing that quietly stops working: a timer that only
 * advances while a screen is open, a summon that disagrees with the odds it
 * printed, a daily that can be farmed. Each of those is checked here.
 */

import { describe, expect, it } from 'vitest';

import { Rng } from '../src/core/rng';
import { DUNGEONS, DUNGEON_BY_ID, dungeonDay } from '../src/data/dungeons';
import { RESEARCH, RESEARCH_BY_ID, researchSeconds } from '../src/data/research';
import { PETS, PET_SLOTS, hatcheryGoal, summonOdds, summonWeights } from '../src/data/pets';
import { RARITIES } from '../src/data/items';
import { Simulation } from '../src/game/combat';
import { deriveStats } from '../src/game/character';
import { activeResearch, researchStats, settleResearch, skipResearch, startResearch } from '../src/game/research';
import { equipPet, petStats, summonPet } from '../src/game/pets';
import { forecast, keysLeft, payoutFor, refreshKeys, runDungeon } from '../src/game/dungeons';
import { addGold, addLevels, gearUp } from '../src/game/devtools';
import { createState, migrate } from '../src/game/state';

function fresh(level = 1) {
  const state = createState('en');
  const sim = new Simulation(state, new Rng(state.rngState));
  if (level > 1) addLevels(sim, level - 1);
  return { state, sim };
}

describe('research', () => {
  it('advances on the save clock, not on wall time', () => {
    const { state } = fresh(1);
    addGold(state, 1_000_000);
    expect(startResearch(state, 'assay').ok).toBe(true);

    // Nothing moved: no game time has passed, however long the test took.
    expect(settleResearch(state)).toBeNull();
    expect(activeResearch(state)?.fraction).toBe(0);

    state.playtimeMs += researchSeconds(RESEARCH_BY_ID.assay, 0) * 1000;
    expect(settleResearch(state)?.id).toBe('assay');
    expect(state.research.levels.assay).toBe(1);
  });

  it('runs one project at a time', () => {
    const { state } = fresh(1);
    addGold(state, 1_000_000);
    expect(startResearch(state, 'assay').ok).toBe(true);
    expect(startResearch(state, 'drills')).toEqual({ ok: false, reason: 'busy' });
  });

  it('refuses a node whose prerequisite is unresearched', () => {
    const { state } = fresh(1);
    addGold(state, 1_000_000);
    expect(startResearch(state, 'masterwork')).toEqual({ ok: false, reason: 'locked' });
  });

  it('charges gold up front and never refunds it on a skip', () => {
    const { state } = fresh(1);
    addGold(state, 1_000_000);
    const before = state.gold;
    startResearch(state, 'assay');
    const afterStart = state.gold;
    expect(afterStart).toBeLessThan(before);

    state.gems = 9999;
    expect(skipResearch(state)).toBe(true);
    expect(state.gold).toBe(afterStart);
    expect(state.research.levels.assay).toBe(1);
  });

  it('never grants more than a node caps at', () => {
    const { state } = fresh(1);
    for (const node of RESEARCH) state.research.levels[node.id] = node.maxLevel + 5;
    const stats = researchStats(state);
    for (const node of RESEARCH) {
      // Every node is a percentage, and the cap is what keeps the ladder from
      // outrunning what combat clamps to.
      expect(stats[node.stat]).toBeLessThanOrEqual(
        RESEARCH.filter((n) => n.stat === node.stat)
          .reduce((sum, n) => sum + n.perLevel * n.maxLevel, 0) + 1e-9);
    }
  });

  it('survives a save that mentions a node this build does not have', () => {
    const { state } = fresh(1);
    state.research.active = { id: 'a_node_from_the_future', startedAt: 0, endsAt: 1 };
    const migrated = migrate(JSON.parse(JSON.stringify(state)));
    expect(migrated?.research.active).toBeNull();
  });
});

describe('companions', () => {
  it('the printed odds are the odds the hatch rolls against', () => {
    const rng = new Rng(1234);
    const { state } = fresh(1);
    state.eggs = 6000;

    const odds = summonOdds(state.pets.summonLevel);
    const seen = Object.fromEntries(RARITIES.map((r) => [r, 0])) as Record<string, number>;
    // The hatchery levels as it goes, so hold it still for the measurement.
    for (let i = 0; i < 6000; i++) {
      const level = state.pets.summonLevel;
      const result = summonPet(state, rng);
      state.pets.summonLevel = level;
      if (result) seen[result.def.rarity]++;
    }
    for (const rarity of RARITIES) {
      if (odds[rarity] < 0.01) continue;
      expect(Math.abs(seen[rarity] / 6000 - odds[rarity]),
        `${rarity} drifted from its printed odds`).toBeLessThan(0.03);
    }
  });

  it('a duplicate levels the companion instead of being lost', () => {
    const { state } = fresh(1);
    state.eggs = 400;
    const rng = new Rng(7);
    for (let i = 0; i < 400; i++) summonPet(state, rng);
    const levels = Object.values(state.pets.owned).map((p) => p.level);
    expect(Math.max(...levels)).toBeGreaterThan(1);
  });

  it('the bench holds three and a pet is never in two slots', () => {
    const { state } = fresh(1);
    for (const def of PETS.slice(0, 4)) state.pets.owned[def.id] = { level: 3, shards: 0 };
    equipPet(state, PETS[0].id, 0);
    equipPet(state, PETS[1].id, 1);
    equipPet(state, PETS[0].id, 2);        // move, not duplicate
    expect(state.pets.equipped.filter((id) => id === PETS[0].id)).toHaveLength(1);
    expect(state.pets.equipped).toHaveLength(PET_SLOTS);
  });

  it('flat companion stats keep pace with the power curve', () => {
    const low = fresh(1).state;
    const high = fresh(80).state;
    for (const state of [low, high]) {
      state.pets.owned.slimeling = { level: 10, shards: 0 };
      state.pets.equipped[0] = 'slimeling';
    }
    // Flat hit points ride the curve, so a level-80 companion is worth more
    // than a level-1 one - a pet that did not scale would be a decoration.
    expect(petStats(high).maxHp).toBeGreaterThan(petStats(low).maxHp * 5);
  });

  it('the hatchery rank never sends a weight negative', () => {
    for (let level = 1; level < 400; level++) {
      const weights = summonWeights(level);
      for (const rarity of RARITIES) expect(weights[rarity]).toBeGreaterThanOrEqual(0);
      expect(hatcheryGoal(level)).toBeGreaterThan(0);
    }
  });
});

describe('dungeons', () => {
  it('hands out keys once a day and not again until it rolls over', () => {
    const { state } = fresh(1);
    const monday = Date.UTC(2026, 0, 5, 12);
    expect(refreshKeys(state, monday)).toBe(true);
    expect(refreshKeys(state, monday + 3600_000)).toBe(false);
    expect(refreshKeys(state, monday + 86_400_000)).toBe(true);
    expect(dungeonDay(monday + 86_400_000)).toBe(dungeonDay(monday) + 1);
  });

  it('a loss costs nothing and a clear costs exactly one key', () => {
    const { state, sim } = fresh(60);
    refreshKeys(state, Date.now());
    const def = DUNGEON_BY_ID.anvil_thief;

    // Naked: the guardian wins, and the key stays in the pocket.
    const before = keysLeft(state, def.id);
    const lost = runDungeon(state, def.id);
    expect(lost.ok).toBe(false);
    expect(keysLeft(state, def.id)).toBe(before);

    gearUp(state, 'legendary', undefined, new Rng(31));
    sim.invalidate();
    const won = runDungeon(state, def.id, deriveStats(state));
    expect(won.ok).toBe(true);
    expect(keysLeft(state, def.id)).toBe(before - 1);
  });

  it('runs out of keys rather than paying forever', () => {
    const { state, sim } = fresh(60);
    gearUp(state, 'mythic', undefined, new Rng(17));
    sim.invalidate();
    refreshKeys(state, Date.now());
    const def = DUNGEONS[0];
    for (let i = 0; i < def.keys; i++) {
      expect(runDungeon(state, def.id, deriveStats(state)).ok).toBe(true);
    }
    const extra = runDungeon(state, def.id, deriveStats(state));
    expect(extra).toMatchObject({ ok: false, reason: 'keys' });
  });

  it('every dungeon is clearable in epic gear at its own level requirement', () => {
    // Seeded gear, twenty times each: `gearUp` rolls inside the bands, and a
    // daily whose clearability depends on which sword fell out is a coin flip
    // dressed up as content.
    for (const def of DUNGEONS) {
      for (let seed = 1; seed <= 20; seed++) {
        const { state, sim } = fresh(Math.max(def.levelReq, 1));
        gearUp(state, 'epic', undefined, new Rng(seed * 977));
        sim.invalidate();
        const shot = forecast(state, def, deriveStats(state));
        expect(shot.clears, `${def.id} failed at level ${def.levelReq} on seed ${seed}`).toBe(true);
      }
    }
  });

  it('and out of reach of a character who has not geared for it', () => {
    // The last two are the point of the ladder: they have to be something to
    // work towards, or the dailies are just a button that pays out.
    for (const def of DUNGEONS.slice(2)) {
      const { state, sim } = fresh(Math.max(def.levelReq, 1));
      gearUp(state, 'common', undefined, new Rng(4242));
      sim.invalidate();
      expect(forecast(state, def, deriveStats(state)).clears,
        `${def.id} is clearable in common gear`).toBe(false);
    }
  });

  it('payouts stay finite at the level cap', () => {
    for (const def of DUNGEONS) {
      const pay = payoutFor(def, 500, 2);
      expect(Number.isFinite(pay.amount)).toBe(true);
      expect(Number.isFinite(pay.gold)).toBe(true);
      // Eggs and gems are counted in single digits; a curve applied to them
      // would hand out thousands and make the hatchery meaningless.
      if (def.reward === 'eggs' || def.reward === 'gems') {
        expect(pay.amount).toBeLessThan(300);
      }
    }
  });
});
