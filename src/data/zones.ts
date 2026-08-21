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
    killsPerStage: 10, stages: 10, reward: 1.0, accent: '#7fc46b' },
  { id: 'thornwood', label: 'zone.thornwood', levelReq: 8, baseLevel: 8, levelPerStage: 1,
    killsPerStage: 10, stages: 10, reward: 1.6, accent: '#5c9a6a' },
  { id: 'crypt', label: 'zone.crypt', levelReq: 18, baseLevel: 18, levelPerStage: 2,
    killsPerStage: 12, stages: 10, reward: 2.6, accent: '#9b8ad6' },
  { id: 'wastes', label: 'zone.wastes', levelReq: 32, baseLevel: 32, levelPerStage: 2,
    killsPerStage: 12, stages: 12, reward: 4.2, accent: '#f2803c' },
  { id: 'frostpeak', label: 'zone.frostpeak', levelReq: 50, baseLevel: 50, levelPerStage: 3,
    killsPerStage: 14, stages: 12, reward: 6.8, accent: '#7fd4f0' },
  { id: 'abyss', label: 'zone.abyss', levelReq: 74, baseLevel: 74, levelPerStage: 3,
    killsPerStage: 14, stages: 14, reward: 11.0, accent: '#3fd0e8' },
  { id: 'spire', label: 'zone.spire', levelReq: 104, baseLevel: 104, levelPerStage: 4,
    killsPerStage: 16, stages: 14, reward: 18.0, accent: '#b07ff0' },
  { id: 'throne', label: 'zone.throne', levelReq: 140, baseLevel: 140, levelPerStage: 5,
    killsPerStage: 18, stages: 20, reward: 30.0, accent: '#ff5ce0' },
];

export const ZONE_BY_ID: Record<string, ZoneDef> = Object.fromEntries(ZONES.map((z) => [z.id, z]));

export function zoneIndex(id: string): number {
  return ZONES.findIndex((z) => z.id === id);
}

/** Enemy level for a given zone and stage. */
export function enemyLevel(zone: ZoneDef, stage: number): number {
  const capped = Math.min(Math.max(1, stage), zone.stages);
  return Math.max(1, Math.round(zone.baseLevel + (capped - 1) * zone.levelPerStage));
}

/** The last zone; clearing its final stage completes a run. */
export const FINAL_ZONE = ZONES[ZONES.length - 1];

export function isRunComplete(zoneId: string, stage: number): boolean {
  return zoneId === FINAL_ZONE.id && stage >= FINAL_ZONE.stages;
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
 * `powerCurve` is exponential, so a level in the thousands overflows float64
 * and turns every stat in the game into Infinity. Nothing should ever reach
 * this - levels cap at 500 and stages cap per zone - but the clamp means a
 * future content addition that miscounts cannot corrupt a save.
 */
export const MAX_CURVE_INPUT = 600;

export function powerCurve(n: number): number {
  const clamped = Math.min(Math.max(1, n), MAX_CURVE_INPUT);
  return Math.pow(1.08, clamped - 1) * (1 + (clamped - 1) * 0.12);
}

/** @deprecated kept as the enemy-facing name for `powerCurve`. */
export function levelScale(level: number): number {
  return powerCurve(level);
}

/** Item level of loot dropped by a given zone/stage. */
export function lootLevel(zone: ZoneDef, stage: number): number {
  return Math.max(1, enemyLevel(zone, stage));
}
