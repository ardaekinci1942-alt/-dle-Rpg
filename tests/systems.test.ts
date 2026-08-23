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
import { ENEMY_BY_ID } from '../src/data/enemies';
import { CHEST_CAP, CHEST_MS, chestEta, chestProgress, chestsWaiting, openChest } from '../src/game/chests';
import { DUNGEONS, DUNGEON_BY_ID, dungeonDay } from '../src/data/dungeons';
import {
  ENDLESS_FIRST, ZONES, endlessId, enemyLevel, makeEndlessZone, nextZoneId, powerCurve,
  zoneById, zoneIndex,
} from '../src/data/zones';
import { RESEARCH, RESEARCH_BY_ID, researchSeconds } from '../src/data/research';
import { PETS, PET_SLOTS, hatcheryGoal, summonOdds, summonWeights } from '../src/data/pets';
import { RARITIES } from '../src/data/items';
import { Simulation } from '../src/game/combat';
import { MAX_LEVEL, deriveStats, xpToNext } from '../src/game/character';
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
  it('every dungeon has a guardian from the bestiary', () => {
    // A daily whose guardian is not a real creature is a coloured rectangle
    // with a number on it; the card cannot draw what does not exist.
    for (const def of DUNGEONS) {
      expect(ENEMY_BY_ID[def.guardian], `${def.id} guardian`).toBeDefined();
    }
  });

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

describe('the endless ladder', () => {
  it('keeps every number finite all the way to the level cap', () => {
    // The old build stopped at level 500 because the curve overflowed float64
    // past it. This is the assertion that says it does not any more.
    for (const level of [1, 220, 500, 2000, 5000, MAX_LEVEL, MAX_LEVEL + 5000]) {
      const curve = powerCurve(level);
      expect(Number.isFinite(curve), `curve at ${level}`).toBe(true);
      // Squared, because damage and hit points both carry the curve and the
      // balance tool multiplies them.
      expect(Number.isFinite(curve * curve), `curve squared at ${level}`).toBe(true);
      // At the cap `xpToNext` is deliberately Infinity - there is no next
      // level - so the check is that everything *below* it is a real number.
      if (level < MAX_LEVEL) expect(Number.isFinite(xpToNext(level))).toBe(true);
    }
  });

  it('generates the same chapter every time it is asked', () => {
    for (const chapter of [9, 17, 64]) {
      expect(makeEndlessZone(chapter)).toEqual(makeEndlessZone(chapter));
      expect(zoneById(endlessId(chapter))).toEqual(makeEndlessZone(chapter));
    }
  });

  it('hands each chapter to the next without a step in enemy level', () => {
    for (let chapter = ENDLESS_FIRST; chapter < ENDLESS_FIRST + 60; chapter++) {
      const here = makeEndlessZone(chapter);
      const next = makeEndlessZone(chapter + 1);
      const lastStage = enemyLevel(here, here.stages);
      // The last stage of a chapter lands within one stage of the next
      // chapter's floor: any gap is a wall, any overlap is a level wasted.
      expect(Math.abs(next.baseLevel - lastStage),
        `chapter ${chapter} does not hand over cleanly`).toBeLessThanOrEqual(here.levelPerStage + 1);
    }
  });

  it('never runs out of road, and orders chapters after the written zones', () => {
    let id = ZONES[0].id;
    let previous = -1;
    for (let i = 0; i < 200; i++) {
      const index = zoneIndex(id);
      expect(index, `${id} is out of order`).toBe(previous + 1);
      previous = index;
      const next = nextZoneId(id);
      expect(next).not.toBe(id);
      expect(zoneById(next), `${next} does not resolve`).toBeTruthy();
      id = next;
    }
  });

  it('refuses a chapter the character has not levelled into', () => {
    const { state, sim } = fresh(1);
    const far = makeEndlessZone(40);
    expect(sim.travelTo(far.id)).toBe(false);
    expect(state.progress.zone).toBe(ZONES[0].id);
  });

  it('stays beatable at every depth', () => {
    // The whole point of one shared curve: a chapter eighty fight should read
    // the same as a chapter nine fight, because both sides scale together.
    for (const chapter of [9, 40, 100]) {
      const zone = makeEndlessZone(chapter);
      const { state, sim } = fresh(1);
      addLevels(sim, zone.levelReq - 1);
      gearUp(state, 'epic', undefined, new Rng(4242));
      sim.invalidate();
      expect(sim.travelTo(zone.id), `cannot reach chapter ${chapter}`).toBe(true);

      const before = state.progress.totalKills;
      sim.advance(300_000, 200_000);
      expect(state.progress.totalKills - before,
        `chapter ${chapter} killed nothing in five minutes`).toBeGreaterThan(50);
      expect(Number.isFinite(deriveStats(state).attack)).toBe(true);
    }
  });
});

describe('supply caches', () => {
  const at = (playtimeMs: number) => {
    const state = createState('en');
    state.playtimeMs = playtimeMs;
    return state;
  };

  it('none are waiting on a new save', () => {
    expect(chestsWaiting(at(0))).toBe(0);
  });

  it('one appears per interval of the save clock', () => {
    expect(chestsWaiting(at(CHEST_MS - 1))).toBe(0);
    expect(chestsWaiting(at(CHEST_MS))).toBe(1);
    expect(chestsWaiting(at(CHEST_MS * 2))).toBe(2);
  });

  it('stops at the cap however long the game runs', () => {
    // The cap is what turns "leave it running" into "look in every so often".
    expect(chestsWaiting(at(CHEST_MS * 500))).toBe(CHEST_CAP);
    expect(chestsWaiting(at(CHEST_MS * 100000))).toBe(CHEST_CAP);
  });

  it('counts an offline gap, having no per-tick handler to miss', () => {
    // The whole reason the count is derived: catch-up moves the clock and
    // nothing else runs.
    const state = at(0);
    state.playtimeMs += CHEST_MS * 2;
    expect(chestsWaiting(state)).toBe(2);
  });

  it('opening one pays out and takes it off the ground', () => {
    const state = at(CHEST_MS * 2);
    const rng = new Rng(99);
    const before = state.gold;
    const reward = openChest(state, rng, () => 'c1');
    expect(reward).not.toBeNull();
    expect(reward!.gold).toBeGreaterThan(0);
    expect(state.gold).toBe(before + reward!.gold);
    expect(state.inventory).toHaveLength(1);
    expect(chestsWaiting(state)).toBe(1);
  });

  it('pays nothing when none are waiting', () => {
    const state = at(0);
    const before = state.gold;
    expect(openChest(state, new Rng(1), () => 'c1')).toBeNull();
    expect(state.gold).toBe(before);
    expect(state.inventory).toHaveLength(0);
  });

  it('is worth opening at any level, because it rides the curve', () => {
    const low = at(CHEST_MS);
    const high = at(CHEST_MS);
    high.hero.level = 400;
    const a = openChest(low, new Rng(3), () => 'a')!;
    const b = openChest(high, new Rng(3), () => 'b')!;
    expect(b.gold).toBeGreaterThan(a.gold * 100);
    expect(Number.isFinite(b.gold)).toBe(true);
  });

  it('the countdown runs down and the ring fills', () => {
    expect(chestEta(at(0))).toBe(CHEST_MS);
    expect(chestEta(at(CHEST_MS * 0.25))).toBeCloseTo(CHEST_MS * 0.75, 0);
    expect(chestProgress(at(CHEST_MS * 0.5))).toBeCloseTo(0.5, 3);
    // Full means full: with the cap reached there is nothing to count toward.
    expect(chestProgress(at(CHEST_MS * 900))).toBe(1);
    expect(chestEta(at(CHEST_MS * 900))).toBe(0);
  });
});
