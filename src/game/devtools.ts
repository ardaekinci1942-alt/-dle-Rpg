/**
 * Developer tools: direct edits to the save, for testing.
 *
 * Every operation here bypasses the rules the game normally enforces, which is
 * the entire point - reaching zone eight legitimately takes hours, and a
 * balance change needs checking in seconds. Nothing in the game calls any of
 * it; the panel is the only caller, and it is off unless switched on.
 *
 * They still go through the same state the simulation reads, so anything they
 * produce is something the game could have produced on its own. A cheat that
 * wrote a shape the game cannot make would test the wrong thing.
 */

import { Rng, freshSeed } from '../core/rng';
import { EQUIP_SLOTS, type EquipSlot, type Rarity } from '../data/items';
import { FORGE_UPGRADES } from '../data/upgrades';
import { ZONES, zoneIndex } from '../data/zones';
import { DUNGEONS } from '../data/dungeons';
import { RESEARCH } from '../data/research';
import { settleResearch } from './research';
import { summonPet } from './pets';
import type { Simulation } from './combat';
import { xpToNext } from './character';
import { rollItem } from './loot';
import { refillQuests } from './quests';
import { INVENTORY_CAP, type GameState, makeUidFactory } from './state';

/**
 * A loot context for the cheats.
 *
 * Fresh randomness by default - a cheat that handed out the same sword every
 * time would be testing one sword - but seedable, because a test that asserts
 * something about geared characters has to be able to gear them the same way
 * twice.
 */
function lootContext(state: GameState, rng?: Rng) {
  return { rng: rng ?? new Rng(freshSeed()), nextUid: makeUidFactory(state) };
}

export function addGold(state: GameState, amount: number): void {
  state.gold = Math.max(0, state.gold + amount);
  if (amount > 0) state.lifetime.totalGold += amount;
}

export function addShards(state: GameState, amount: number): void {
  state.shards = Math.max(0, state.shards + amount);
}

export function addGems(state: GameState, amount: number): void {
  state.gems = Math.max(0, state.gems + amount);
}

export function addEggs(state: GameState, amount: number): void {
  state.eggs = Math.max(0, state.eggs + amount);
}

/** Refills every dungeon key, without waiting for the daily reset. */
export function refillKeys(state: GameState): void {
  for (const def of DUNGEONS) state.dungeons.keys[def.id] = def.keys;
}

/** Finishes whatever research is running, and takes no payment for it. */
export function finishResearch(state: GameState): boolean {
  if (!state.research.active) return false;
  state.research.active = { ...state.research.active, endsAt: state.playtimeMs };
  return settleResearch(state) !== null;
}

/** Raises every research node by `count` ranks, ignoring time and gold. */
export function addResearch(state: GameState, count: number): void {
  for (const node of RESEARCH) {
    state.research.levels[node.id] =
      Math.min(node.maxLevel, (state.research.levels[node.id] ?? 0) + count);
  }
}

export function addMaterials(state: GameState, dust: number, essence: number): void {
  state.materials.dust = Math.max(0, state.materials.dust + dust);
  state.materials.essence = Math.max(0, state.materials.essence + essence);
}

/** Levels the hero up, awarding talent points exactly as a real level would. */
export function addLevels(sim: Simulation, count: number): void {
  const events: never[] = [];
  for (let i = 0; i < count; i++) {
    sim.grantXp(xpToNext(sim.state.hero.level), events as never);
  }
  sim.invalidate();
}

/**
 * Raises the hero to whatever the given zone asks for and travels there.
 *
 * Level first, because `travelTo` refuses a zone the character has not earned
 * - and it should keep refusing, including for a cheat that forgot to check.
 */
export function jumpToZone(sim: Simulation, zoneId: string, stage = 1): boolean {
  const zone = ZONES.find((z) => z.id === zoneId);
  if (!zone) return false;

  if (sim.state.hero.level < zone.levelReq) {
    addLevels(sim, zone.levelReq - sim.state.hero.level);
  }
  if (!sim.travelTo(zone.id)) return false;

  sim.state.progress.stage = Math.max(1, Math.min(stage, zone.stages));
  const progress = sim.state.progress;
  if (zoneIndex(zone.id) >= zoneIndex(progress.highestZone)) {
    progress.highestZone = zone.id;
    progress.highestStage = Math.max(progress.highestStage, progress.stage);
  }
  return true;
}

/** Drops `count` items at the current zone's item level. */
export function spawnItems(state: GameState, count: number, rarity?: Rarity, rng?: Rng): void {
  const ctx = lootContext(state, rng);
  const ilvl = Math.max(1, state.hero.level);
  for (let i = 0; i < count; i++) {
    if (state.inventory.length >= INVENTORY_CAP) break;
    state.inventory.push(rollItem(ctx, { ilvl, rarity, magicFind: 2 }));
    state.lifetime.itemsFound++;
  }
}

/**
 * A default base per slot, so a full kit is reproducible between runs.
 *
 * The weapon is overridable because the three weapon families behave
 * differently on screen - a bow fires arrows, a staff casts, a sword swings -
 * and testing one means being able to ask for it.
 */
const BASE_FOR_SLOT: Record<EquipSlot, string> = {
  weapon: 'sword', offhand: 'shield', helm: 'helm', chest: 'chest',
  gloves: 'gloves', boots: 'boots', ring1: 'ring', ring2: 'ring', amulet: 'amulet',
};

/** Fills every equipment slot with a fresh item of the given rarity. */
export function gearUp(state: GameState, rarity: Rarity, weapon?: string, rng?: Rng): void {
  const ctx = lootContext(state, rng);
  const ilvl = Math.max(1, state.hero.level);
  for (const slot of EQUIP_SLOTS) {
    const base = slot === 'weapon' ? weapon ?? BASE_FOR_SLOT.weapon : BASE_FOR_SLOT[slot];
    state.equipment[slot] = rollItem(ctx, { ilvl, rarity, base, noSpecial: true });
  }
}

export function clearBag(state: GameState): number {
  const count = state.inventory.length;
  state.inventory = [];
  return count;
}

/** Marks every posted contract as finished, without paying them out. */
export function finishQuests(state: GameState): void {
  for (const quest of state.quests) quest.target = 0;
  refillQuests(state);
}

export function addForgeLevels(state: GameState, count: number): void {
  for (const def of FORGE_UPGRADES) {
    state.forge[def.id] = Math.min(def.maxLevel, (state.forge[def.id] ?? 0) + count);
  }
}

/** Empties the current pack, as though everything in it had been killed. */
export function clearPack(sim: Simulation): void {
  for (const enemy of [...sim.enemies]) enemy.hp = 0;
  sim.enemies = [];
}

export function healFull(sim: Simulation): void {
  sim.state.hero.hp = sim.derived.maxHp;
}

/** Hatches `count` eggs, granting them first so the roll always has one. */
export function hatch(sim: Simulation, count: number): void {
  addEggs(sim.state, count);
  for (let i = 0; i < count; i++) sim.roll((rng) => summonPet(sim.state, rng));
  sim.invalidate();
}
