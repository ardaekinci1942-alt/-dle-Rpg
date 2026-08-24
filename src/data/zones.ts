/**
 * Zones and the stage ladder.
 *
 * Progression is: kill `killsPerStage` trash to summon the zone boss, beat the
 * boss to advance a stage. Stages keep scaling past the last authored zone so
 * the endgame never hits a wall - late zones simply keep raising enemy level.
 */

export interface ZoneDef {
  id: string;
  label: string;
  /** Player level required to travel here. */
  levelReq: number;
  /** Enemy level at stage 1 of this zone. */
  baseLevel: number;
  /** Enemy level added per stage cleared inside the zone. */
  levelPerStage: number;
  /** Trash kills needed before the boss appears. */
  killsPerStage: number;
  /**
   * How many stages this zone holds. The ladder stops here rather than
   * climbing forever: an unbounded stage count means enemy level - and with
   * it the item level of everything that drops - grows without limit, and
   * both sides of the fight escalate together into numeric overflow. Running
   * out of stages is what sends a finished character to Ascension.
   */
  stages: number;
  /** Multiplies gold and xp for everything in the zone. */
  reward: number;
  /** Accent colour used by the UI for this zone. */
  accent: string;
}

export const ZONES: ZoneDef[] = [
  { id: 'meadows', label: 'zone.meadows', levelReq: 1, baseLevel: 1, levelPerStage: 1,
    killsPerStage: 16, stages: 10, reward: 1.0, accent: '#7fc46b' },
  { id: 'thornwood', label: 'zone.thornwood', levelReq: 8, baseLevel: 8, levelPerStage: 1,
    killsPerStage: 18, stages: 10, reward: 1.6, accent: '#5c9a6a' },
  { id: 'dunes', label: 'zone.dunes', levelReq: 13, baseLevel: 13, levelPerStage: 1,
    killsPerStage: 19, stages: 10, reward: 2.0, accent: '#e8c46a' },
  { id: 'crypt', label: 'zone.crypt', levelReq: 18, baseLevel: 18, levelPerStage: 2,
    killsPerStage: 20, stages: 10, reward: 2.6, accent: '#9b8ad6' },
  { id: 'marsh', label: 'zone.marsh', levelReq: 25, baseLevel: 25, levelPerStage: 2,
    killsPerStage: 21, stages: 10, reward: 3.4, accent: '#6fae7a' },
  { id: 'wastes', label: 'zone.wastes', levelReq: 32, baseLevel: 32, levelPerStage: 2,
    killsPerStage: 22, stages: 12, reward: 4.2, accent: '#f2803c' },
  { id: 'cavern', label: 'zone.cavern', levelReq: 41, baseLevel: 41, levelPerStage: 2,
    killsPerStage: 23, stages: 12, reward: 5.4, accent: '#5fd8c8' },
  { id: 'frostpeak', label: 'zone.frostpeak', levelReq: 50, baseLevel: 50, levelPerStage: 3,
    killsPerStage: 24, stages: 12, reward: 6.8, accent: '#7fd4f0' },
  { id: 'skyreach', label: 'zone.skyreach', levelReq: 62, baseLevel: 62, levelPerStage: 3,
    killsPerStage: 25, stages: 12, reward: 8.8, accent: '#8fc4ff' },
  { id: 'abyss', label: 'zone.abyss', levelReq: 74, baseLevel: 74, levelPerStage: 3,
    killsPerStage: 26, stages: 14, reward: 11.0, accent: '#3fd0e8' },
  { id: 'necropolis', label: 'zone.necropolis', levelReq: 88, baseLevel: 88, levelPerStage: 3,
    killsPerStage: 27, stages: 14, reward: 14.2, accent: '#e0576a' },
  { id: 'spire', label: 'zone.spire', levelReq: 104, baseLevel: 104, levelPerStage: 4,
    killsPerStage: 28, stages: 14, reward: 18.0, accent: '#b07ff0' },
  { id: 'dreamveil', label: 'zone.dreamveil', levelReq: 121, baseLevel: 121, levelPerStage: 4,
    killsPerStage: 29, stages: 14, reward: 23.0, accent: '#7fe0c8' },
  { id: 'throne', label: 'zone.throne', levelReq: 140, baseLevel: 140, levelPerStage: 5,
    killsPerStage: 30, stages: 20, reward: 30.0, accent: '#ff5ce0' },
];

export const ZONE_BY_ID: Record<string, ZoneDef> = Object.fromEntries(ZONES.map((z) => [z.id, z]));

// --------------------------------------------------------------------------
// the endless ladder
// --------------------------------------------------------------------------
/**
 * After the authored zones the road keeps going.
 *
 * The story ends at the Throne, and that ending stays where it is - but an
 * idle game that stops having somewhere to walk is an idle game that stops.
 * Chapters past the Throne are generated rather than written: same rosters,
 * same backdrops, a level band that keeps climbing, and a number in the
 * banner. A player who wants to see how far the road goes can keep going
 * until the level cap, which is thousands of levels away.
 */
export const ENDLESS_FIRST = ZONES.length + 1;   // the Throne is the last chapter
export const ENDLESS_STAGES = 25;
/** Enemy level at the first endless chapter, and how far each chapter climbs. */
export const ENDLESS_BASE = 250;
export const ENDLESS_SPAN = 100;

/** The chapter number behind an endless id, or null for an authored zone. */
export function endlessChapter(id: string): number | null {
  const match = /^endless_(\d+)$/.exec(id);
  if (!match) return null;
  const chapter = Number(match[1]);
  return chapter >= ENDLESS_FIRST ? chapter : null;
}

export function endlessId(chapter: number): string {
  return `endless_${Math.max(ENDLESS_FIRST, Math.floor(chapter))}`;
}

/**
 * Builds one endless chapter.
 *
 * Deterministic in its chapter number and nothing else, so two devices, a save
 * from last week and the balance tool all agree on what chapter forty is.
 */
export function makeEndlessZone(chapter: number): ZoneDef {
  const n = Math.max(ENDLESS_FIRST, Math.floor(chapter));
  const step = n - ENDLESS_FIRST;
  const art = ZONES[step % ZONES.length];
  const baseLevel = ENDLESS_BASE + step * ENDLESS_SPAN;
  return {
    id: endlessId(n),
    label: 'zone.endless',
    levelReq: baseLevel,
    baseLevel,
    // The stages inside a chapter carry it exactly as far as the next
    // chapter's floor and no further. Anything steeper and enemy level runs
    // away from the hero *within* a chapter, which is the shape of a wall.
    levelPerStage: ENDLESS_SPAN / ENDLESS_STAGES,
    killsPerStage: 30,
    stages: ENDLESS_STAGES,
    // Rewards keep pace with the curve rather than with the chapter number, so
    // a chapter forty kill is worth what a chapter forty kill costs.
    reward: FINAL_ZONE_REWARD * Math.pow(1.55, step + 1),
    accent: art.accent,
  };
}

/** Any zone the game can be in, authored or generated. */
export function zoneById(id: string): ZoneDef | undefined {
  const authored = ZONE_BY_ID[id];
  if (authored) return authored;
  const chapter = endlessChapter(id);
  return chapter === null ? undefined : makeEndlessZone(chapter);
}

/**
 * Where a zone sits in the running order.
 *
 * Authored zones come first and endless chapters continue from there, so the
 * same comparison that gates travel and tracks the furthest point reached
 * works either side of the Throne.
 */
export function zoneIndex(id: string): number {
  const authored = ZONES.findIndex((z) => z.id === id);
  if (authored >= 0) return authored;
  const chapter = endlessChapter(id);
  return chapter === null ? -1 : ZONES.length + (chapter - ENDLESS_FIRST);
}

/** The zone whose artwork and roster a generated chapter borrows. */
export function zoneArt(id: string): string {
  const chapter = endlessChapter(id);
  if (chapter === null) return id;
  return ZONES[(chapter - ENDLESS_FIRST) % ZONES.length].id;
}

/** The chapter number shown in the banner: 1..8 authored, then onward. */
export function chapterNumber(id: string): number {
  return zoneIndex(id) + 1;
}

/** What opens once a zone is cleared. The road never runs out. */
export function nextZoneId(id: string): string {
  const index = zoneIndex(id);
  if (index < 0) return ZONES[0].id;
  if (index + 1 < ZONES.length) return ZONES[index + 1].id;
  return endlessId(ENDLESS_FIRST + (index + 1 - ZONES.length));
}

/** Enemy level for a given zone and stage. */
export function enemyLevel(zone: ZoneDef, stage: number): number {
  const capped = Math.min(Math.max(1, stage), zone.stages);
  return Math.max(1, Math.round(zone.baseLevel + (capped - 1) * zone.levelPerStage));
}

/** The last authored zone; clearing its final stage finishes the *story*. */
export const FINAL_ZONE = ZONES[ZONES.length - 1];
const FINAL_ZONE_REWARD = FINAL_ZONE.reward;

/**
 * True once the written road is walked to its end.
 *
 * This is what plays the epilogue and unlocks Ascension. It is deliberately
 * not the end of the game: past here the endless chapters take over, and a
 * player can either ascend or keep walking.
 */
export function isRunComplete(zoneId: string, stage: number): boolean {
  return zoneIndex(zoneId) >= ZONES.length - 1 && stage >= FINAL_ZONE.stages;
}

/**
 * The game's single power curve.
 *
 * Enemy stats, gear stats and the hero's own level-granted stats are all
 * expressed as a constant times `powerCurve(n)`. Anchoring everything to one
 * function is what keeps the difficulty flat across 200 levels: if the curve
 * is retuned, both sides of every fight move together, so no zone can silently
 * become a wall.
 *
 * Only *flat* stats use it. Percentages (crit chance, attack speed, dodge)
 * grow linearly with item level instead, because a percentage that compounded
 * exponentially would hit its cap within a few zones.
 */
/**
 * Ceiling on the curve's input.
 *
 * The curve is exponential, so far enough out it overflows float64 and turns
 * every stat in the game into Infinity. Nothing should reach this - levels cap
 * below it and stages cap per zone - but the clamp means a future content
 * addition that miscounts cannot corrupt a save.
 */
export const MAX_CURVE_INPUT = 10_500;

/**
 * Where the curve eases off.
 *
 * Below the knee the game climbs at eight percent a level, which is what makes
 * the first two hundred levels feel like they are going somewhere. Held at
 * that rate the curve passes 10^300 before level four thousand and every
 * number in the game becomes Infinity - which is why the old build stopped at
 * five hundred. Above the knee the rate drops to two and a half percent, and
 * because *both sides of every fight read the same curve*, a gentler slope
 * changes nothing about the balance: it only buys thousands more levels of
 * headroom inside float64.
 */
export const CURVE_KNEE = 220;
const KNEE_BASE = Math.pow(1.08, CURVE_KNEE - 1) * (1 + (CURVE_KNEE - 1) * 0.12);

export function powerCurve(n: number): number {
  const clamped = Math.min(Math.max(1, n), MAX_CURVE_INPUT);
  if (clamped <= CURVE_KNEE) {
    return Math.pow(1.08, clamped - 1) * (1 + (clamped - 1) * 0.12);
  }
  const past = clamped - CURVE_KNEE;
  return KNEE_BASE * Math.pow(1.025, past) * (1 + past * 0.02);
}

/** @deprecated kept as the enemy-facing name for `powerCurve`. */
export function levelScale(level: number): number {
  return powerCurve(level);
}

/** Item level of loot dropped by a given zone/stage. */
export function lootLevel(zone: ZoneDef, stage: number): number {
  return Math.max(1, enemyLevel(zone, stage));
}
