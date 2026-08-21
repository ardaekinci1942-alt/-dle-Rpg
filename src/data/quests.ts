/**
 * Quests: rolling objectives that give the next hour a shape.
 *
 * Three are active at a time and each is replaced the moment it is claimed, so
 * there is always something specific to be working toward - which is the
 * difference between "kill things until you feel like stopping" and a session
 * with a point to it.
 *
 * Every goal is measured from counters the simulation already keeps, so a
 * quest can never disagree with what actually happened, including across an
 * offline stretch.
 */

export type QuestGoal =
  | 'kills'          // enemies slain
  | 'bosses'         // bosses slain
  | 'stage'          // stage reached in the current zone
  | 'rareFinds'      // items found at rare or better
  | 'goldSpent'      // gold put back into the world
  | 'salvaged'       // items broken down
  | 'enhance'        // highest +N on any worn item
  | 'level';         // character level

export interface QuestTemplate {
  id: string;
  goal: QuestGoal;
  label: string;
  icon: string;
  /** Target = base * tierScale^tier, rounded. */
  base: number;
  scale: number;
  /** Reward multipliers, applied to a level-scaled reward budget. */
  gold: number;
  shards: number;
  dust: number;
  /** Roll weight. */
  weight: number;
  /** Not offered before this character level. */
  minLevel?: number;
}

export const QUEST_TEMPLATES: QuestTemplate[] = [
  { id: 'cull', goal: 'kills', label: 'quest.cull', icon: 'sword',
    base: 40, scale: 1.35, gold: 1.0, shards: 0, dust: 0.6, weight: 100 },
  { id: 'hunt', goal: 'bosses', label: 'quest.hunt', icon: 'helm',
    base: 2, scale: 1.3, gold: 1.4, shards: 2, dust: 0.4, weight: 70 },
  { id: 'delve', goal: 'stage', label: 'quest.delve', icon: 'scroll',
    base: 3, scale: 1.25, gold: 1.2, shards: 1, dust: 0.3, weight: 60 },
  { id: 'collector', goal: 'rareFinds', label: 'quest.collector', icon: 'lootbox',
    base: 5, scale: 1.3, gold: 1.1, shards: 1, dust: 0.8, weight: 70, minLevel: 4 },
  { id: 'patron', goal: 'goldSpent', label: 'quest.patron', icon: 'gold',
    base: 400, scale: 1.6, gold: 0.6, shards: 1, dust: 1.2, weight: 55, minLevel: 6 },
  { id: 'scrapper', goal: 'salvaged', label: 'quest.scrapper', icon: 'mace',
    base: 8, scale: 1.35, gold: 0.9, shards: 0, dust: 1.5, weight: 60, minLevel: 6 },
  { id: 'smith', goal: 'enhance', label: 'quest.smith', icon: 'chest',
    base: 2, scale: 1.5, gold: 1.3, shards: 2, dust: 0.5, weight: 40, minLevel: 10 },
  { id: 'ascendant', goal: 'level', label: 'quest.ascendant', icon: 'shard',
    base: 3, scale: 1.2, gold: 1.5, shards: 1, dust: 0.5, weight: 50 },
];

export const QUEST_BY_ID: Record<string, QuestTemplate> =
  Object.fromEntries(QUEST_TEMPLATES.map((q) => [q.id, q]));

/** How many quests are offered at once. */
export const QUEST_SLOTS = 3;

/** Target for a template at a given tier. */
export function questTarget(template: QuestTemplate, tier: number): number {
  return Math.max(1, Math.round(template.base * Math.pow(template.scale, tier)));
}
