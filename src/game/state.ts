/**
 * The save file.
 *
 * `GameState` is the single serialisable source of truth: everything on screen
 * is derived from it, and nothing outside it survives a reload. `migrate()`
 * upgrades older saves in place so a released build never has to reject a
 * player's file.
 */

import { freshSeed } from '../core/rng';
import { EQUIP_SLOTS, type EquipSlot, type Item, type Rarity } from '../data/items';
import type { ActiveQuest } from './quests';
import type { Stats } from '../data/stats';
import { ZONES } from '../data/zones';
import { RESEARCH_BY_ID } from '../data/research';
import { PET_BY_ID, PET_SLOTS } from '../data/pets';

/**
 * A temporary stat grant.
 *
 * `expiresAt` is measured against the save's `playtimeMs`, not wall-clock time
 * and not a per-session counter. Playtime is the only clock that both persists
 * across reloads and advances at exactly the rate the simulation does, so a
 * ten-minute elixir survives the app being closed and cannot be extended by
 * leaving the game shut.
 */
export interface BuffInstance {
  talentId: string;
  stats: Partial<Stats>;
  expiresAt: number;
}

export const SAVE_VERSION = 1;
export const SAVE_KEY = 'aether-idle.save.v1';

export type Language = 'tr' | 'en';

export interface HeroState {
  name: string;
  level: number;
  xp: number;
  /** Current hp, carried between fights so a bad stretch actually hurts. */
  hp: number;
  talentPoints: number;
  talents: Record<string, number>;
}

export interface ProgressState {
  zone: string;
  stage: number;
  /** Trash kills accumulated toward summoning this stage's boss. */
  kills: number;
  bossActive: boolean;
  /** Furthest point ever reached, used to gate travel and ascension. */
  highestZone: string;
  highestStage: number;
  totalKills: number;
  bossKills: number;
  /** When true the run farms the current stage instead of advancing. */
  farming: boolean;
}

export interface ShopEntry {
  item: Item;
  price: number;
  sold: boolean;
}

export interface ShopState {
  stock: ShopEntry[];
  /** Epoch ms when the stock rolls over on its own. */
  refreshAt: number;
  /** Paid rerolls used since the last free refresh; each costs more. */
  rerolls: number;
  potions: { health: number; mana: number; elixir: number };
}

export interface SettingsState {
  lang: Language;
  sfx: boolean;
  music: boolean;
  /** Auto-sell anything at or below this rarity as it drops. */
  autoSell: Rarity | null;
  /** Auto-equip a drop when it scores higher than what is worn. */
  autoEquip: boolean;
  /** Move on to the next zone the moment one is cleared and unlocked. */
  autoTravel: boolean;
  reducedMotion: boolean;
  /**
   * Halves the stage's frame rate and drops its incidental effects.
   *
   * Separate from `reducedMotion`, which is an accessibility choice about
   * movement; this one is about the battery, and an idle game is left open
   * for hours at a time.
   */
  powerSaver: boolean;
  showDamageNumbers: boolean;
  /** Small floating text for gold, experience and drops on every kill. */
  showRewardText: boolean;
  /**
   * Developer panel: speed control and direct state edits.
   *
   * On during development and persisted, so a testing session survives a
   * reload. Closing the panel switches it off, which is how it goes away for
   * a release build - there is one flag to flip here and no other trace.
   */
  devMode: boolean;
}

export interface LifetimeStats {
  totalGold: number;
  goldSpent: number;
  totalXp: number;
  itemsFound: number;
  itemsSold: number;
  itemsSalvaged: number;
  reforges: number;
  /** Rare-or-better drops, which one quest line counts. */
  rareFinds: number;
  questsDone: number;
  deaths: number;
  bestItemScore: number;
  bestItemUid: string | null;
}

/** Crafting materials, earned by breaking gear down rather than selling it. */
export interface Materials {
  /** Iron dust: enhancement fuel, drops from anything. */
  dust: number;
  /** Aether essence: re-rolls affixes, only comes off rare and better. */
  essence: number;
}

/** Research: what has been finished, and what is currently running. */
export interface ResearchState {
  levels: Record<string, number>;
  /**
   * The node under way, if any. `endsAt` is measured against `playtimeMs` -
   * the save's own clock - so a queue advances while the game runs, survives a
   * reload, catches up offline, and cannot be cheated by closing the app.
   */
  active: { id: string; startedAt: number; endsAt: number } | null;
}

/** One companion the player owns. */
export interface OwnedPet {
  level: number;
  /** Duplicates banked toward the next level. */
  shards: number;
}

export interface PetState {
  owned: Record<string, OwnedPet>;
  /** Pet ids in the three ride-along slots; null is an empty slot. */
  equipped: (string | null)[];
  /** Hatchery level: raises the odds of the summon table. */
  summonLevel: number;
  /** Summons banked toward the next hatchery level. */
  summonProgress: number;
}

export interface DungeonState {
  /** Keys left today, per dungeon id. */
  keys: Record<string, number>;
  /** The dungeon day the keys were last handed out on. */
  day: number;
  /** Lifetime clears, per dungeon id. */
  clears: Record<string, number>;
}

export interface AscensionState {
  count: number;
  /** Spendable aether earned from past runs. */
  points: number;
  /** Permanent multipliers bought with aether. */
  bonuses: Record<string, number>;
}

export interface GameState {
  version: number;
  seed: number;
  rngState: number;
  itemCounter: number;

  createdAt: number;
  lastSeen: number;
  playtimeMs: number;

  hero: HeroState;
  /** Buffs still running; persisted so a long elixir is not lost on reload. */
  buffs: BuffInstance[];
  equipment: Record<EquipSlot, Item | null>;
  inventory: Item[];
  gold: number;
  shards: number;
  /** Premium currency: dungeon payouts, and the only way to skip a wait. */
  gems: number;
  /** Unhatched companion eggs. */
  eggs: number;
  materials: Materials;
  /** Permanent smithy upgrade levels, keyed by upgrade id. */
  forge: Record<string, number>;

  progress: ProgressState;
  /** The quest board; always topped up to QUEST_SLOTS. */
  quests: ActiveQuest[];
  /** Story beats already shown, so a chapter card plays once. */
  seenBeats: string[];
  shop: ShopState;
  settings: SettingsState;
  lifetime: LifetimeStats;
  ascension: AscensionState;
  research: ResearchState;
  pets: PetState;
  dungeons: DungeonState;
  /**
   * Supply caches already opened. How many are *waiting* is derived from this
   * against `playtimeMs`, so the count survives an offline gap where no
   * per-tick handler runs.
   */
  chestsClaimed: number;
}

export const INVENTORY_CAP = 120;

export function emptyEquipment(): Record<EquipSlot, Item | null> {
  const out = {} as Record<EquipSlot, Item | null>;
  for (const slot of EQUIP_SLOTS) out[slot] = null;
  return out;
}

/**
 * The sword the hero starts with.
 *
 * A character with an empty weapon slot swings a bare hand, and on screen that
 * reads as the hero waving at the wolf rather than attacking it - the first
 * fight is the worst possible place to be unclear about what is happening.
 * Built as a literal rather than rolled, because `rollItem` lives in the loot
 * module and the loot module reads this one; an empty `rolls` record already
 * means 'the middle of every band', which is exactly what a starter should be.
 */
function starterWeapon(): Item {
  return { uid: 'i0', base: 'sword', rarity: 'common', ilvl: 1, rolls: {}, affixes: [], plus: 0 };
}

/**
 * Whether the device asks for less movement.
 *
 * Read once, when a save is first created, so it seeds the setting rather
 * than overriding a player who later turns it back on.
 */
function prefersReducedMotion(): boolean {
  return typeof matchMedia === 'function'
    && matchMedia('(prefers-reduced-motion: reduce)').matches;
}

export function createState(lang: Language = 'tr', name = 'Aether'): GameState {
  const now = Date.now();
  const seed = freshSeed();
  return {
    version: SAVE_VERSION,
    seed,
    rngState: seed,
    // 'i0' is spoken for by the starting sword.
    itemCounter: 1,

    createdAt: now,
    lastSeen: now,
    playtimeMs: 0,

    hero: { name, level: 1, xp: 0, hp: 0, talentPoints: 1, talents: {} },
    buffs: [],
    equipment: { ...emptyEquipment(), weapon: starterWeapon() },
    inventory: [],
    gold: 25,
    shards: 0,
    gems: 0,
    eggs: 3,
    materials: { dust: 0, essence: 0 },
    forge: {},

    progress: {
      zone: ZONES[0].id,
      stage: 1,
      kills: 0,
      bossActive: false,
      highestZone: ZONES[0].id,
      highestStage: 1,
      totalKills: 0,
      bossKills: 0,
      farming: false,
    },
    quests: [],
    seenBeats: [],
    shop: {
      stock: [],
      refreshAt: 0,
      rerolls: 0,
      potions: { health: 3, mana: 0, elixir: 0 },
    },
    settings: {
      lang,
      sfx: true,
      music: true,
      autoSell: null,
      autoEquip: true,
      autoTravel: true,
      reducedMotion: prefersReducedMotion(),
      powerSaver: false,
      showDamageNumbers: true,
      showRewardText: true,
      devMode: true,
    },
    lifetime: {
      totalGold: 0, goldSpent: 0, totalXp: 0, itemsFound: 0, itemsSold: 0,
      itemsSalvaged: 0, reforges: 0, rareFinds: 0, questsDone: 0,
      deaths: 0, bestItemScore: 0, bestItemUid: null,
    },
    ascension: { count: 0, points: 0, bonuses: {} },
    research: { levels: {}, active: null },
    pets: { owned: {}, equipped: [null, null, null], summonLevel: 1, summonProgress: 0 },
    dungeons: { keys: {}, day: 0, clears: {} },
    chestsClaimed: 0,
  };
}

/**
 * Brings an older save up to the current schema.
 *
 * Written defensively rather than assuming shape: a save may have been written
 * by a build that is newer on one device and older on another, and losing a
 * player's progress is worse than silently filling in a default.
 */
/**
 * Brings one item up to the current shape.
 *
 * Items gained a `rolls` record when bases started declaring stat bands. A
 * save written before that has items without it, and every stat lookup would
 * throw on load - the whole game, on a file that is otherwise perfectly
 * good. Missing rolls default to the middle of each band, which is exactly
 * what the item used to grant.
 */
function migrateItem(item: Item | null | undefined): Item | null {
  if (!item || typeof item !== 'object' || typeof item.base !== 'string') return null;
  return {
    ...item,
    rolls: item.rolls && typeof item.rolls === 'object' ? item.rolls : {},
    affixes: Array.isArray(item.affixes) ? item.affixes : [],
    ilvl: Math.max(1, Math.floor(item.ilvl ?? 1)),
    plus: Math.max(0, Math.floor(item.plus ?? 0)),
  };
}

export function migrate(raw: unknown): GameState | null {
  if (!raw || typeof raw !== 'object') return null;
  const data = raw as Partial<GameState>;
  if (typeof data.hero !== 'object' || !data.hero) return null;

  const fresh = createState(data.settings?.lang ?? 'tr');
  const state: GameState = {
    ...fresh,
    ...data,
    version: SAVE_VERSION,
    hero: { ...fresh.hero, ...data.hero, talents: { ...(data.hero.talents ?? {}) } },
    buffs: Array.isArray(data.buffs) ? data.buffs : [],
    equipment: { ...fresh.equipment, ...(data.equipment ?? {}) },
    inventory: Array.isArray(data.inventory) ? data.inventory : [],
    progress: { ...fresh.progress, ...(data.progress ?? {}) },
    quests: Array.isArray(data.quests) ? data.quests : [],
    seenBeats: Array.isArray(data.seenBeats) ? data.seenBeats : [],
    shop: {
      ...fresh.shop,
      ...(data.shop ?? {}),
      potions: { ...fresh.shop.potions, ...(data.shop?.potions ?? {}) },
      stock: Array.isArray(data.shop?.stock) ? data.shop.stock : [],
    },
    settings: { ...fresh.settings, ...(data.settings ?? {}) },
    lifetime: { ...fresh.lifetime, ...(data.lifetime ?? {}) },
    materials: { ...fresh.materials, ...(data.materials ?? {}) },
    forge: { ...(data.forge ?? {}) },
    ascension: {
      ...fresh.ascension,
      ...(data.ascension ?? {}),
      bonuses: { ...(data.ascension?.bonuses ?? {}) },
    },
    research: {
      levels: { ...(data.research?.levels ?? {}) },
      active: data.research?.active ?? null,
    },
    pets: {
      ...fresh.pets,
      ...(data.pets ?? {}),
      owned: { ...(data.pets?.owned ?? {}) },
      // Always exactly three slots, however many a save from another build had.
      equipped: Array.from({ length: PET_SLOTS },
        (_, i) => data.pets?.equipped?.[i] ?? null),
    },
    dungeons: {
      ...fresh.dungeons,
      ...(data.dungeons ?? {}),
      keys: { ...(data.dungeons?.keys ?? {}) },
      clears: { ...(data.dungeons?.clears ?? {}) },
    },
    chestsClaimed: Number(data.chestsClaimed) || 0,
  };

  for (const slot of EQUIP_SLOTS) state.equipment[slot] = migrateItem(state.equipment[slot]);
  state.inventory = state.inventory
    .map(migrateItem)
    .filter((item): item is Item => item !== null);
  state.shop.stock = state.shop.stock
    .map((entry) => {
      const item = migrateItem(entry?.item);
      return item ? { ...entry, item } : null;
    })
    .filter((entry): entry is ShopEntry => entry !== null);

  // A save from a build that knew a zone this one does not must not strand the
  // player in a zone that no longer exists.
  if (!ZONES.some((z) => z.id === state.progress.zone)) state.progress.zone = ZONES[0].id;
  if (!ZONES.some((z) => z.id === state.progress.highestZone)) {
    state.progress.highestZone = state.progress.zone;
  }
  state.hero.level = Math.max(1, Math.floor(state.hero.level));
  state.gold = Math.max(0, state.gold);
  state.gems = Math.max(0, state.gems ?? 0);
  state.eggs = Math.max(0, state.eggs ?? 0);
  // A research node that no longer exists must not leave the queue jammed.
  if (state.research.active && !RESEARCH_BY_ID[state.research.active.id]) {
    state.research.active = null;
  }
  state.pets.equipped = state.pets.equipped.map((id) =>
    id && PET_BY_ID[id] ? id : null);
  state.itemCounter = Math.max(state.itemCounter ?? 0, state.inventory.length);
  return state;
}

/** Mints ids that stay unique across a save's whole lifetime. */
export function makeUidFactory(state: GameState): () => string {
  return () => `i${(state.itemCounter++).toString(36)}`;
}
