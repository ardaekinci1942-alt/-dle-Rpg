/**
 * Daily dungeons.
 *
 * The one part of the game that is not idle: four fixed challenges, two keys
 * each per day, and a key is only spent on a clear. They exist to give a
 * session a shape - something to open the app for - and to be the only source
 * of the materials the other systems eat, so those systems have a floor under
 * them that farming trash cannot flood.
 *
 * A run is resolved against the same combat maths the live fight uses rather
 * than by rolling dice: whether the hero clears is a fact about their build,
 * and a player who fails should be able to look at the number they were short
 * by and know what to go fix.
 */

/** What a clear pays out. Each dungeon feeds exactly one system. */
export type DungeonReward = 'dust' | 'essence' | 'eggs' | 'gems';

export interface DungeonDef {
  id: string;
  label: string;
  blurb: string;
  /** The zone whose backdrop and palette the card is drawn with. */
  zone: string;
  icon: string;
  /**
   * The creature standing in the way, by bestiary id.
   *
   * A dungeon card without one is a coloured rectangle with a number on it:
   * the player is being asked to spend a key on nothing they can picture. The
   * sprite is cut out of the creature's own animation strip, so a guardian
   * costs no new art.
   */
  guardian: string;
  reward: DungeonReward;
  /** Character level the dungeon opens at. */
  levelReq: number;
  /** Keys granted per daily reset. */
  keys: number;
  /**
   * The guardian, in the same units every enemy in the game uses: stats at
   * level 1, multiplied by the shared power curve at the dungeon's level.
   *
   * Read against the bestiary rather than invented: a zone boss sits around
   * 200 hp / 12 attack / 5 armour at level one, so a guardian is two to four
   * times a boss and no more. Numbers picked without that anchor produce a
   * daily nobody can ever clear, which is the same as no daily at all.
   */
  hp: number;
  attack: number;
  armor: number;
  /** Attacks per second. */
  speed: number;
  /** Seconds the hero gets before the run is called a failure. */
  timeLimit: number;
  /** Base payout, before the level multiplier and any dungeon-yield bonus. */
  payout: number;
}

export const DUNGEONS: DungeonDef[] = [
  {
    id: 'anvil_thief', label: 'dungeon.anvilThief', blurb: 'dungeon.anvilThief.desc',
    zone: 'meadows', icon: 'mace', guardian: 'bandit_chief', reward: 'dust', levelReq: 5, keys: 2,
    hp: 420, attack: 12, armor: 5, speed: 0.8, timeLimit: 60, payout: 260,
  },
  {
    id: 'ghost_town', label: 'dungeon.ghostTown', blurb: 'dungeon.ghostTown.desc',
    zone: 'crypt', icon: 'shard', guardian: 'wailing_ghost', reward: 'essence', levelReq: 18, keys: 2,
    hp: 470, attack: 12, armor: 7, speed: 0.8, timeLimit: 75, payout: 55,
  },
  {
    id: 'the_swarm', label: 'dungeon.theSwarm', blurb: 'dungeon.theSwarm.desc',
    zone: 'thornwood', icon: 'lootbox', guardian: 'giant_spider', reward: 'eggs', levelReq: 30, keys: 2,
    hp: 560, attack: 13, armor: 6, speed: 1.0, timeLimit: 90, payout: 3,
  },
  {
    id: 'zombie_rush', label: 'dungeon.zombieRush', blurb: 'dungeon.zombieRush.desc',
    zone: 'wastes', icon: 'potion_health', guardian: 'rotting_zombie', reward: 'gems', levelReq: 45, keys: 2,
    hp: 640, attack: 14, armor: 8, speed: 0.9, timeLimit: 110, payout: 12,
  },
];

export const DUNGEON_BY_ID: Record<string, DungeonDef> =
  Object.fromEntries(DUNGEONS.map((d) => [d.id, d]));

/**
 * The level a dungeon is fought at.
 *
 * Tracks the character rather than sitting still, so a dungeon stays a test of
 * the current build instead of becoming a formality twenty levels later. It
 * lags slightly, because a daily that can never be cleared is not content.
 */
export function dungeonLevel(def: DungeonDef, heroLevel: number): number {
  return Math.max(def.levelReq, Math.round(def.levelReq + (heroLevel - def.levelReq) * 0.92));
}

/** Local hour the day rolls over, matching the reference's 03:00 reset. */
export const RESET_HOUR = 3;

/**
 * Which "dungeon day" a timestamp falls in.
 *
 * Counted from a fixed epoch in whole days after shifting by the reset hour,
 * so comparing two of these answers "has the day rolled over" without any
 * calendar arithmetic and without breaking across a month boundary.
 */
export function dungeonDay(now: number): number {
  return Math.floor((now - RESET_HOUR * 3600_000) / 86_400_000);
}
