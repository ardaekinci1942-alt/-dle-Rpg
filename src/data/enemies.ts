/**
 * The bestiary.
 *
 * The `id` of every entry here doubles as the filename of its sprite in
 * public/assets/sprites. `tests/assets.test.ts` cross-checks this list against
 * the art pipeline's manifest so a renamed enemy can never ship with a missing
 * texture.
 */

export type EnemyTrait =
  | 'armored'      // extra armour, slow
  | 'swift'        // attacks fast, low hp
  | 'brute'        // heavy hits, slow
  | 'caster'       // ignores a share of armour
  | 'evasive'      // sometimes dodges
  | 'regenerator'; // heals while alive

export interface EnemyDef {
  id: string;
  label: string;
  zone: string;
  boss: boolean;
  /**
   * Stats at enemy level 1. Combat multiplies them by `powerCurve(level)`.
   *
   * These numbers live in one band across every zone on purpose: a late-game
   * enemy is dangerous because its *level* is high, not because its base
   * numbers were hand-inflated. Escalating both would stack a second growth
   * curve on top of the shared one and turn the back half of the game into a
   * wall the hero's own scaling can never catch.
   *
   * Read them as a shape instead: within a zone, who is the tank, who is the
   * glass cannon, who is the bruiser.
   */
  hp: number;
  attack: number;
  armor: number;
  /** Attacks per second. */
  speed: number;
  /** Reward multipliers relative to the zone's baseline. */
  xp: number;
  gold: number;
  traits?: EnemyTrait[];
}

const E = (
  id: string, zone: string, hp: number, attack: number, armor: number,
  speed: number, xp: number, gold: number, traits?: EnemyTrait[], boss = false,
): EnemyDef => ({ id, label: `enemy.${id}`, zone, boss, hp, attack, armor, speed, xp, gold, traits });

export const ENEMIES: EnemyDef[] = [
  // -- Whispering Meadows -------------------------------------------------
  E('green_slime', 'meadows', 30, 4, 0, 0.55, 1.0, 1.0, ['regenerator']),
  E('meadow_rat', 'meadows', 20, 5, 0, 1.05, 0.9, 0.9, ['swift']),
  E('wild_boar', 'meadows', 42, 7, 2, 0.6, 1.2, 1.1, ['brute']),
  E('road_bandit', 'meadows', 32, 6, 1, 0.85, 1.15, 1.5, ['evasive']),
  E('bandit_chief', 'meadows', 180, 11, 4, 0.75, 5.0, 6.0, ['brute'], true),

  // -- Thornwood ----------------------------------------------------------
  E('dire_wolf', 'thornwood', 34, 7, 1, 1.0, 1.0, 0.9, ['swift']),
  E('goblin_raider', 'thornwood', 40, 6, 2, 0.85, 1.0, 1.3),
  E('thorn_sprite', 'thornwood', 26, 7, 0, 1.2, 1.1, 1.0, ['evasive', 'caster']),
  E('giant_spider', 'thornwood', 44, 8, 2, 0.8, 1.25, 1.0, ['evasive']),
  E('goblin_warlord', 'thornwood', 200, 12, 6, 0.7, 5.2, 6.4, ['brute', 'armored'], true),

  // -- Sunken Crypt -------------------------------------------------------
  E('restless_skeleton', 'crypt', 46, 7, 5, 0.8, 1.0, 1.0, ['armored']),
  E('rotting_zombie', 'crypt', 68, 6, 2, 0.5, 1.15, 1.0, ['brute', 'regenerator']),
  E('crypt_bat', 'crypt', 28, 7, 0, 1.45, 0.95, 0.9, ['swift', 'evasive']),
  E('wailing_ghost', 'crypt', 38, 9, 0, 0.9, 1.2, 1.2, ['caster', 'evasive']),
  E('bone_colossus', 'crypt', 260, 13, 9, 0.6, 5.5, 6.8, ['brute', 'armored'], true),

  // -- Ember Wastes -------------------------------------------------------
  E('ember_imp', 'wastes', 30, 8, 1, 1.25, 1.0, 1.1, ['swift', 'caster']),
  E('magma_golem', 'wastes', 88, 8, 12, 0.45, 1.35, 1.2, ['brute', 'armored']),
  E('ash_wraith', 'wastes', 42, 9, 2, 0.95, 1.15, 1.1, ['caster', 'evasive']),
  E('salamander', 'wastes', 52, 7, 5, 0.9, 1.2, 1.1),
  E('cinder_drake', 'wastes', 300, 14, 11, 0.72, 6.0, 7.5, ['caster', 'brute'], true),

  // -- Frostpeak ----------------------------------------------------------
  E('frost_wolf', 'frostpeak', 36, 8, 3, 1.1, 1.0, 1.0, ['swift']),
  E('ice_shard', 'frostpeak', 32, 9, 1, 1.0, 1.05, 1.15, ['caster']),
  E('snow_yeti', 'frostpeak', 82, 10, 8, 0.55, 1.35, 1.2, ['brute']),
  E('frost_mage', 'frostpeak', 40, 10, 2, 0.85, 1.25, 1.35, ['caster']),
  E('frost_titan', 'frostpeak', 340, 15, 14, 0.6, 6.4, 8.0, ['armored', 'brute'], true),

  // -- Abyssal Depths -----------------------------------------------------
  E('deep_lurker', 'abyss', 48, 9, 4, 1.0, 1.0, 1.05, ['evasive']),
  E('kraken_spawn', 'abyss', 66, 9, 6, 0.8, 1.2, 1.1, ['brute']),
  E('abyss_siren', 'abyss', 40, 11, 2, 0.9, 1.3, 1.4, ['caster']),
  E('angler_horror', 'abyss', 46, 9, 3, 1.15, 1.15, 1.1, ['swift', 'caster']),
  E('leviathan', 'abyss', 380, 16, 13, 0.68, 6.8, 8.6, ['brute', 'caster'], true),

  // -- Shattered Spire ----------------------------------------------------
  E('arcane_sentry', 'spire', 78, 9, 14, 0.7, 1.05, 1.1, ['armored']),
  E('void_acolyte', 'spire', 44, 12, 3, 0.95, 1.25, 1.35, ['caster']),
  E('mirror_knight', 'spire', 70, 10, 12, 0.85, 1.3, 1.2, ['armored', 'evasive']),
  E('rune_wisp', 'spire', 34, 10, 1, 1.3, 1.1, 1.2, ['swift', 'caster', 'evasive']),
  E('archmagus', 'spire', 400, 17, 12, 0.8, 7.2, 9.4, ['caster', 'regenerator'], true),

  // -- Aether Throne ------------------------------------------------------
  E('void_reaver', 'throne', 58, 11, 6, 0.95, 1.1, 1.15, ['caster']),
  E('fallen_seraph', 'throne', 72, 11, 10, 0.9, 1.3, 1.3, ['armored', 'evasive']),
  E('chaos_hound', 'throne', 46, 12, 4, 1.25, 1.15, 1.1, ['swift', 'brute']),
  E('star_devourer', 'throne', 66, 12, 5, 0.85, 1.35, 1.4, ['caster', 'regenerator']),
  E('aether_sovereign', 'throne', 460, 18, 14, 0.85, 8.0, 11.0, ['brute', 'caster', 'armored'], true),
];

export const ENEMY_BY_ID: Record<string, EnemyDef> = Object.fromEntries(ENEMIES.map((e) => [e.id, e]));

export function enemiesOfZone(zone: string): EnemyDef[] {
  return ENEMIES.filter((e) => e.zone === zone && !e.boss);
}

export function bossOfZone(zone: string): EnemyDef {
  const boss = ENEMIES.find((e) => e.zone === zone && e.boss);
  if (!boss) throw new Error(`zone "${zone}" has no boss defined`);
  return boss;
}

/**
 * Trait effects, read by combat. Kept here so a designer can retune a trait
 * once instead of hunting through the combat loop.
 */
export const TRAIT_EFFECTS: Record<EnemyTrait, {
  hp?: number; attack?: number; armor?: number; speed?: number;
  armorPierce?: number; dodge?: number; regenPerSec?: number;
}> = {
  armored: { armor: 1.6, speed: 0.9 },
  swift: { speed: 1.35, hp: 0.8 },
  brute: { attack: 1.3, speed: 0.85, hp: 1.15 },
  caster: { armorPierce: 0.5 },
  evasive: { dodge: 0.12 },
  regenerator: { regenPerSec: 0.015 },
};
