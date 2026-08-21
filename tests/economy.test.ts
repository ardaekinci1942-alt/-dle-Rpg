/**
 * The gold loop and the contract board.
 *
 * These cover the systems that give gold somewhere to go and the run a shape:
 * a ladder that absorbs any income, gear that can be improved rather than only
 * replaced, and objectives that read from the same counters the simulation
 * keeps rather than a second tally that can drift.
 */

import { describe, expect, it } from 'vitest';

import { Rng } from '../src/core/rng';
import { Simulation } from '../src/game/combat';
import { deriveStats } from '../src/game/character';
import { createState, makeUidFactory } from '../src/game/state';
import { rollItem } from '../src/game/loot';
import { itemStats } from '../src/data/items';
import { FORGE_UPGRADES, MAX_PLUS, upgradeCost } from '../src/data/upgrades';
import {
  buyUpgrade, enhance, enhanceCosts, forgeLevel, reforge, reforgePrice,
  salvage, salvageBelow, salvagePreview,
} from '../src/game/smithy';
import {
  claimQuest, claimableCount, questComplete, questProgress, refillQuests,
} from '../src/game/quests';
import { QUEST_SLOTS } from '../src/data/quests';

function stateWithItem(base = 'sword', rarity: 'rare' | 'epic' = 'rare') {
  const state = createState('en');
  state.hero.level = 30;
  const ctx = { rng: new Rng(7), nextUid: makeUidFactory(state) };
  const item = rollItem(ctx, { ilvl: 30, base, rarity, noSpecial: true });
  return { state, item, ctx };
}

describe('permanent upgrades', () => {
  it('cost climbs geometrically, so any income has somewhere to go', () => {
    const def = FORGE_UPGRADES[0];
    let previous = 0;
    for (const level of [0, 10, 25, 50, 100]) {
      const cost = upgradeCost(def, level);
      expect(cost).toBeGreaterThan(previous);
      expect(Number.isFinite(cost)).toBe(true);
      previous = cost;
    }
    // A hundred levels in, one level should cost far more than the first.
    expect(upgradeCost(def, 100)).toBeGreaterThan(upgradeCost(def, 0) * 1000);
  });

  it('buying takes exactly the gold it charges and grants the level', () => {
    const state = createState('en');
    state.gold = 10_000;
    const cost = upgradeCost(FORGE_UPGRADES[0], 0);

    expect(buyUpgrade(state, 'edge', 1).ok).toBe(true);
    expect(state.gold).toBe(10_000 - cost);
    expect(forgeLevel(state, 'edge')).toBe(1);
  });

  it('refuses a purchase it cannot afford, without taking anything', () => {
    const state = createState('en');
    state.gold = 5;
    const before = state.gold;
    const result = buyUpgrade(state, 'edge', 1);
    expect(result).toEqual({ ok: false, reason: 'gold' });
    expect(state.gold).toBe(before);
    expect(forgeLevel(state, 'edge')).toBe(0);
  });

  it('"max" spends down without ever going negative', () => {
    const state = createState('en');
    state.gold = 25_000;
    expect(buyUpgrade(state, 'edge', 'max').ok).toBe(true);
    expect(state.gold).toBeGreaterThanOrEqual(0);
    expect(forgeLevel(state, 'edge')).toBeGreaterThan(3);
    // Whatever is left must genuinely be too little for one more level.
    expect(state.gold).toBeLessThan(upgradeCost(FORGE_UPGRADES[0], forgeLevel(state, 'edge')));
  });

  it('upgrades actually reach the character sheet', () => {
    const state = createState('en');
    state.hero.level = 20;
    const before = deriveStats(state).attack;
    state.gold = 1_000_000;
    buyUpgrade(state, 'edge', 20);
    expect(deriveStats(state).attack).toBeGreaterThan(before);
  });
});

describe('enhancement', () => {
  it('raises the item\'s whole contribution', () => {
    const { state, item } = stateWithItem();
    const before = itemStats(item).attack ?? 0;
    state.gold = 10_000_000;
    state.materials.dust = 10_000;

    expect(enhance(state, item).ok).toBe(true);
    expect(item.plus).toBe(1);
    expect(itemStats(item).attack ?? 0).toBeGreaterThan(before);
  });

  it('charges both gold and dust, and refuses when either is short', () => {
    const { state, item } = stateWithItem();
    const { gold, dust } = enhanceCosts(item);

    state.gold = gold;
    state.materials.dust = dust - 1;
    expect(enhance(state, item)).toEqual({ ok: false, reason: 'dust' });

    state.materials.dust = dust;
    state.gold = gold - 1;
    expect(enhance(state, item)).toEqual({ ok: false, reason: 'gold' });
    expect(item.plus ?? 0).toBe(0);
  });

  it('stops at the cap', () => {
    const { state, item } = stateWithItem();
    state.gold = Number.MAX_SAFE_INTEGER;
    state.materials.dust = 1e9;
    for (let i = 0; i < MAX_PLUS + 4; i++) enhance(state, item);
    expect(item.plus).toBe(MAX_PLUS);
    expect(enhance(state, item)).toEqual({ ok: false, reason: 'max' });
  });
});

describe('salvage', () => {
  it('pays out dust, and essence only from rare and better', () => {
    const common = salvagePreview({
      uid: 'a', base: 'sword', rarity: 'common', ilvl: 20, rolls: {}, affixes: [],
    });
    const epic = salvagePreview({
      uid: 'b', base: 'sword', rarity: 'epic', ilvl: 20, rolls: {}, affixes: [],
    });
    expect(common.dust).toBeGreaterThan(0);
    expect(common.essence).toBe(0);
    expect(epic.essence).toBeGreaterThan(0);
  });

  it('removes the item and credits the materials', () => {
    const { state, item } = stateWithItem();
    state.inventory.push(item);
    const expected = salvagePreview(item);

    const gain = salvage(state, item.uid);
    expect(gain).toEqual(expected);
    expect(state.inventory).toHaveLength(0);
    expect(state.materials.dust).toBe(expected.dust);
  });

  it('never breaks a locked, set or unique item', () => {
    const state = createState('en');
    const ctx = { rng: new Rng(3), nextUid: makeUidFactory(state) };
    const plain = rollItem(ctx, { ilvl: 20, base: 'helm', rarity: 'common', noSpecial: true });
    const locked = rollItem(ctx, { ilvl: 20, base: 'boots', rarity: 'common', noSpecial: true });
    locked.locked = true;
    const setPiece = rollItem(ctx, { ilvl: 20, base: 'gloves', rarity: 'common', noSpecial: true });
    setPiece.set = 'bulwark';
    const unique = rollItem(ctx, { ilvl: 20, base: 'dagger', rarity: 'common', noSpecial: true });
    unique.unique = 'widowfang';
    state.inventory = [plain, locked, setPiece, unique];

    const result = salvageBelow(state, 'rare');
    expect(result.count).toBe(1);
    expect(state.inventory.map((i) => i.uid).sort())
      .toEqual([locked.uid, setPiece.uid, unique.uid].sort());
  });
});

describe('reforge', () => {
  it('re-rolls the modifiers and charges essence', () => {
    const { state, item } = stateWithItem('sword', 'epic');
    const price = reforgePrice(item);
    state.materials.essence = price;
    const before = item.affixes.map((a) => `${a.id}:${a.roll.toFixed(4)}`).join('|');

    expect(reforge(state, item).ok).toBe(true);
    expect(state.materials.essence).toBe(0);
    expect(item.affixes).toHaveLength(4);
    expect(item.affixes.map((a) => `${a.id}:${a.roll.toFixed(4)}`).join('|')).not.toBe(before);
  });

  it('refuses without essence, changing nothing', () => {
    const { state, item } = stateWithItem('sword', 'epic');
    state.materials.essence = 0;
    const before = JSON.stringify(item.affixes);
    expect(reforge(state, item)).toEqual({ ok: false, reason: 'essence' });
    expect(JSON.stringify(item.affixes)).toBe(before);
  });
});

describe('contracts', () => {
  it('the board fills and stays full', () => {
    const state = createState('en');
    refillQuests(state);
    expect(state.quests).toHaveLength(QUEST_SLOTS);
    expect(new Set(state.quests.map((q) => q.id)).size).toBe(QUEST_SLOTS);
  });

  it('progress is read from the simulation, including offline', () => {
    const state = createState('en');
    state.quests = [{ id: 'cull', tier: 0, target: 10, start: 0 }];

    const sim = new Simulation(state, new Rng(5));
    sim.advance(120 * 1000);

    expect(questProgress(state, state.quests[0])).toBe(state.progress.totalKills);
  });

  it('a goal that can go down is measured against a level, not a delta', () => {
    const state = createState('en');
    state.progress.stage = 5;
    // 'delve' is absolute: the target already includes where the player was.
    state.quests = [{ id: 'delve', tier: 0, target: 8, start: 5 }];
    expect(questComplete(state, state.quests[0])).toBe(false);

    state.progress.stage = 8;
    expect(questComplete(state, state.quests[0])).toBe(true);

    // A wipe drops a stage; the quest must go back to incomplete, not negative.
    state.progress.stage = 6;
    expect(questProgress(state, state.quests[0])).toBe(6);
    expect(questComplete(state, state.quests[0])).toBe(false);
  });

  it('claiming pays out and posts a replacement', () => {
    const state = createState('en');
    state.quests = [{ id: 'cull', tier: 0, target: 1, start: 0 }];
    state.progress.totalKills = 5;
    const gold = state.gold;

    expect(claimableCount(state)).toBe(1);
    const result = claimQuest(state, 0);
    expect(result.ok).toBe(true);
    expect(state.gold).toBeGreaterThan(gold);
    expect(state.lifetime.questsDone).toBe(1);
    expect(state.quests).toHaveLength(QUEST_SLOTS);
  });

  it('refuses to claim an unfinished contract', () => {
    const state = createState('en');
    state.quests = [{ id: 'cull', tier: 0, target: 100, start: 0 }];
    const gold = state.gold;
    expect(claimQuest(state, 0)).toEqual({ ok: false, reason: 'incomplete' });
    expect(state.gold).toBe(gold);
  });
});
