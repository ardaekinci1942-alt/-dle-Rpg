/**
 * The research tree.
 *
 * A second progression track that costs *time* rather than clicks. The smithy
 * absorbs gold the moment you have it; research makes you wait, which is what
 * gives an idle game a reason to be running while nobody is watching.
 *
 * Time is measured in the save's own `playtimeMs`, never wall-clock. That is
 * the only clock in the game that survives a reload, advances at exactly the
 * rate the simulation does, and cannot be skipped by closing the app - and it
 * means the developer panel's speed control accelerates research the same way
 * it accelerates everything else.
 *
 * Every node grants a percentage, because the ladder has to be able to run for
 * days without outrunning the caps combat clamps to.
 */

import type { StatKey } from './stats';

export const RESEARCH_BRANCHES = ['forge', 'might', 'insight', 'legacy'] as const;
export type ResearchBranch = (typeof RESEARCH_BRANCHES)[number];

export interface ResearchNode {
  id: string;
  branch: ResearchBranch;
  label: string;
  icon: string;
  maxLevel: number;
  stat: StatKey;
  /** Percentage granted per level. */
  perLevel: number;
  /** Nodes that must have at least one level before this one unlocks. */
  requires: string[];
  /** Seconds the first level takes, in simulated game time. */
  baseSeconds: number;
  baseGold: number;
}

/**
 * Four branches, each answering a different question about the run: what the
 * fight pays, how hard it hits, how the abilities behave, and what survives
 * an ascension.
 */
export const RESEARCH: ResearchNode[] = [
  // -- forge: what a kill is worth --------------------------------------
  { id: 'assay',      branch: 'forge', label: 'res.assay',      icon: 'gold',    maxLevel: 5,
    stat: 'goldFind',  perLevel: 0.06, requires: [],           baseSeconds: 90,   baseGold: 400 },
  { id: 'appraisal',  branch: 'forge', label: 'res.appraisal',  icon: 'lootbox', maxLevel: 5,
    stat: 'magicFind', perLevel: 0.05, requires: ['assay'],    baseSeconds: 150,  baseGold: 1200 },
  { id: 'tempering',  branch: 'forge', label: 'res.tempering',  icon: 'mace',    maxLevel: 5,
    stat: 'attackPct', perLevel: 0.04, requires: ['assay'],    baseSeconds: 210,  baseGold: 2600 },
  { id: 'masterwork', branch: 'forge', label: 'res.masterwork', icon: 'shard',   maxLevel: 5,
    stat: 'critDamage', perLevel: 0.09, requires: ['tempering', 'appraisal'], baseSeconds: 340, baseGold: 6400 },

  // -- might: how hard the hero hits ------------------------------------
  { id: 'drills',     branch: 'might', label: 'res.drills',     icon: 'sword',   maxLevel: 5,
    stat: 'attackPct', perLevel: 0.05, requires: [],           baseSeconds: 110,  baseGold: 500 },
  { id: 'footwork',   branch: 'might', label: 'res.footwork',   icon: 'boots',   maxLevel: 5,
    stat: 'attackSpeed', perLevel: 0.025, requires: ['drills'], baseSeconds: 190, baseGold: 1600 },
  { id: 'bulwark',    branch: 'might', label: 'res.bulwark',    icon: 'shield',  maxLevel: 5,
    stat: 'armorPct',  perLevel: 0.06, requires: ['drills'],   baseSeconds: 190,  baseGold: 1600 },
  { id: 'constitution', branch: 'might', label: 'res.constitution', icon: 'chest', maxLevel: 5,
    stat: 'maxHpPct',  perLevel: 0.06, requires: ['bulwark'],  baseSeconds: 300,  baseGold: 5200 },

  // -- insight: abilities, pets, the things that tick on their own -------
  { id: 'focus_lens', branch: 'insight', label: 'res.focusLens', icon: 'orb',    maxLevel: 5,
    stat: 'skillPower', perLevel: 0.07, requires: [],          baseSeconds: 130,  baseGold: 700 },
  { id: 'cadence',    branch: 'insight', label: 'res.cadence',   icon: 'staff',  maxLevel: 5,
    stat: 'cooldownReduction', perLevel: 0.025, requires: ['focus_lens'], baseSeconds: 230, baseGold: 2200 },
  { id: 'kinship',    branch: 'insight', label: 'res.kinship',   icon: 'amulet', maxLevel: 5,
    stat: 'petPower',  perLevel: 0.10, requires: ['focus_lens'], baseSeconds: 230, baseGold: 2200 },
  { id: 'attunement', branch: 'insight', label: 'res.attunement', icon: 'tome',  maxLevel: 5,
    stat: 'armorPen',  perLevel: 0.03, requires: ['cadence', 'kinship'], baseSeconds: 380, baseGold: 7800 },

  // -- legacy: what carries across runs ---------------------------------
  { id: 'scholarship', branch: 'legacy', label: 'res.scholarship', icon: 'scroll', maxLevel: 5,
    stat: 'xpGain',    perLevel: 0.07, requires: [],           baseSeconds: 120,  baseGold: 600 },
  { id: 'keyforging', branch: 'legacy', label: 'res.keyforging', icon: 'key',     maxLevel: 3,
    stat: 'dungeonYield', perLevel: 0.12, requires: ['scholarship'], baseSeconds: 260, baseGold: 3000 },
  { id: 'reliquary',  branch: 'legacy', label: 'res.reliquary',  icon: 'ring',    maxLevel: 5,
    stat: 'bossDamage', perLevel: 0.06, requires: ['scholarship'], baseSeconds: 260, baseGold: 3000 },
  { id: 'ascendancy', branch: 'legacy', label: 'res.ascendancy', icon: 'elixir',  maxLevel: 3,
    stat: 'aetherGain', perLevel: 0.10, requires: ['keyforging', 'reliquary'], baseSeconds: 460, baseGold: 12000 },
];

export const RESEARCH_BY_ID: Record<string, ResearchNode> =
  Object.fromEntries(RESEARCH.map((n) => [n.id, n]));

export function nodesOfBranch(branch: ResearchBranch): ResearchNode[] {
  return RESEARCH.filter((n) => n.branch === branch);
}

/**
 * How long the next level takes, in simulated seconds.
 *
 * Geometric, like every other ladder in the game: the first level of a node is
 * a coffee break and the last is an evening, which is what keeps a research
 * queue worth checking back on for the length of a run rather than for an hour.
 */
export function researchSeconds(node: ResearchNode, level: number): number {
  return Math.round(node.baseSeconds * Math.pow(2.15, level));
}

export function researchGold(node: ResearchNode, level: number): number {
  return Math.round(node.baseGold * Math.pow(2.6, level));
}

/** Gems that buy out the remaining wait. Scales with the time left, not the node. */
export function skipCost(remainingMs: number): number {
  return Math.max(1, Math.ceil(remainingMs / 60_000) * 2);
}
