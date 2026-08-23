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
  E('green_slime', 'meadows', 23, 4, 0, 0.55, 1.0, 1.0, ['regenerator']),
  E('meadow_rat', 'meadows', 16, 5, 0, 1.05, 0.9, 0.9, ['swift']),
  E('wild_boar', 'meadows', 33, 7, 2, 0.6, 1.2, 1.1, ['brute']),
  E('road_bandit', 'meadows', 25, 6, 1, 0.85, 1.15, 1.5, ['evasive']),
  E('bandit_chief', 'meadows', 180, 11, 4, 0.75, 5.0, 6.0, ['brute'], true),

  // -- Thornwood ----------------------------------------------------------
  E('dire_wolf', 'thornwood', 27, 7, 1, 1.0, 1.0, 0.9, ['swift']),
  E('goblin_raider', 'thornwood', 31, 6, 2, 0.85, 1.0, 1.3),
  E('thorn_sprite', 'thornwood', 20, 7, 0, 1.2, 1.1, 1.0, ['evasive', 'caster']),
  E('giant_spider', 'thornwood', 34, 8, 2, 0.8, 1.25, 1.0, ['evasive']),
  E('goblin_warlord', 'thornwood', 200, 12, 6, 0.7, 5.2, 6.4, ['brute', 'armored'], true),

  // -- Scorched Dunes ------------------------------------------------------
  E('dust_jackal', 'dunes', 25, 7, 1, 1.1, 1.0, 1.0, ['swift']),
  E('sand_creeper', 'dunes', 29, 7, 2, 0.95, 1.05, 1.0, ['evasive']),
  E('mirage_djinn', 'dunes', 24, 8, 0, 1.0, 1.15, 1.25, ['caster', 'evasive']),
  E('husk_marauder', 'dunes', 36, 7, 3, 0.8, 1.1, 1.2),
  E('dune_tyrant', 'dunes', 190, 11, 5, 0.75, 5.1, 6.2, ['brute'], true),

  // -- Sunken Crypt -------------------------------------------------------
  E('restless_skeleton', 'crypt', 36, 7, 5, 0.8, 1.0, 1.0, ['armored']),
  E('rotting_zombie', 'crypt', 53, 6, 2, 0.5, 1.15, 1.0, ['brute', 'regenerator']),
  E('crypt_bat', 'crypt', 22, 7, 0, 1.45, 0.95, 0.9, ['swift', 'evasive']),
  E('wailing_ghost', 'crypt', 30, 9, 0, 0.9, 1.2, 1.2, ['caster', 'evasive']),
  E('bone_colossus', 'crypt', 260, 13, 9, 0.6, 5.5, 6.8, ['brute', 'armored'], true),

  // -- Mistfen Marsh -------------------------------------------------------
  E('bog_lurker', 'marsh', 44, 8, 3, 0.85, 1.05, 1.0, ['evasive']),
  E('fen_toad', 'marsh', 58, 7, 2, 0.6, 1.2, 1.1, ['brute', 'regenerator']),
  E('swamp_shade', 'marsh', 32, 9, 1, 0.95, 1.2, 1.25, ['caster', 'evasive']),
  E('mire_serpent', 'marsh', 40, 9, 2, 1.05, 1.15, 1.1, ['swift']),
  E('marsh_hierophant', 'marsh', 240, 12, 6, 0.8, 5.4, 6.6, ['caster', 'regenerator'], true),

  // -- Ember Wastes -------------------------------------------------------
  E('ember_imp', 'wastes', 23, 8, 1, 1.25, 1.0, 1.1, ['swift', 'caster']),
  E('magma_golem', 'wastes', 69, 8, 12, 0.45, 1.35, 1.2, ['brute', 'armored']),
  E('ash_wraith', 'wastes', 33, 9, 2, 0.95, 1.15, 1.1, ['caster', 'evasive']),
  E('salamander', 'wastes', 41, 7, 5, 0.9, 1.2, 1.1),
  E('cinder_drake', 'wastes', 300, 14, 11, 0.72, 6.0, 7.5, ['caster', 'brute'], true),

  // -- Crystal Hollow ------------------------------------------------------
  E('crystal_crawler', 'cavern', 38, 8, 6, 0.9, 1.05, 1.0, ['armored']),
  E('glow_moth', 'cavern', 27, 9, 1, 1.3, 1.1, 1.15, ['swift', 'evasive']),
  E('geode_golem', 'cavern', 72, 9, 13, 0.5, 1.35, 1.2, ['brute', 'armored']),
  E('shard_wisp', 'cavern', 29, 10, 2, 1.05, 1.2, 1.3, ['caster']),
  E('prism_warden', 'cavern', 290, 14, 12, 0.65, 5.8, 7.2, ['armored', 'brute'], true),

  // -- Frostpeak ----------------------------------------------------------
  E('frost_wolf', 'frostpeak', 28, 8, 3, 1.1, 1.0, 1.0, ['swift']),
  E('ice_shard', 'frostpeak', 25, 9, 1, 1.0, 1.05, 1.15, ['caster']),
  E('snow_yeti', 'frostpeak', 64, 10, 8, 0.55, 1.35, 1.2, ['brute']),
  E('frost_mage', 'frostpeak', 31, 10, 2, 0.85, 1.25, 1.35, ['caster']),
  E('frost_titan', 'frostpeak', 340, 15, 14, 0.6, 6.4, 8.0, ['armored', 'brute'], true),

  // -- Skyreach Isles ------------------------------------------------------
  E('gale_harrier', 'skyreach', 33, 10, 2, 1.25, 1.05, 1.0, ['swift', 'evasive']),
  E('cloud_ray', 'skyreach', 48, 9, 5, 0.85, 1.2, 1.1),
  E('storm_herald', 'skyreach', 36, 11, 3, 0.95, 1.25, 1.35, ['caster']),
  E('sky_sentinel', 'skyreach', 66, 10, 11, 0.7, 1.35, 1.2, ['armored']),
  E('tempest_roc', 'skyreach', 360, 15, 11, 0.72, 6.6, 8.3, ['swift', 'brute'], true),

  // -- Abyssal Depths -----------------------------------------------------
  E('deep_lurker', 'abyss', 37, 9, 4, 1.0, 1.0, 1.05, ['evasive']),
  E('kraken_spawn', 'abyss', 51, 9, 6, 0.8, 1.2, 1.1, ['brute']),
  E('abyss_siren', 'abyss', 31, 11, 2, 0.9, 1.3, 1.4, ['caster']),
  E('angler_horror', 'abyss', 36, 9, 3, 1.15, 1.15, 1.1, ['swift', 'caster']),
  E('leviathan', 'abyss', 380, 16, 13, 0.68, 6.8, 8.6, ['brute', 'caster'], true),

  // -- Crimson Necropolis --------------------------------------------------
  E('bone_legionnaire', 'necropolis', 52, 11, 9, 0.85, 1.05, 1.05, ['armored']),
  E('blood_acolyte', 'necropolis', 38, 12, 3, 0.95, 1.25, 1.4, ['caster']),
  E('grave_titan', 'necropolis', 78, 11, 13, 0.55, 1.35, 1.2, ['brute', 'armored']),
  E('carrion_wing', 'necropolis', 34, 12, 2, 1.3, 1.15, 1.1, ['swift', 'evasive']),
  E('crimson_lich', 'necropolis', 420, 16, 12, 0.78, 7.0, 9.0, ['caster', 'regenerator'], true),

  // -- Shattered Spire ----------------------------------------------------
  E('arcane_sentry', 'spire', 61, 9, 14, 0.7, 1.05, 1.1, ['armored']),
  E('void_acolyte', 'spire', 34, 12, 3, 0.95, 1.25, 1.35, ['caster']),
  E('mirror_knight', 'spire', 55, 10, 12, 0.85, 1.3, 1.2, ['armored', 'evasive']),
  E('rune_wisp', 'spire', 27, 10, 1, 1.3, 1.1, 1.2, ['swift', 'caster', 'evasive']),
  E('archmagus', 'spire', 400, 17, 12, 0.8, 7.2, 9.4, ['caster', 'regenerator'], true),

  // -- The Dreamveil -------------------------------------------------------
  E('dream_eater', 'dreamveil', 42, 12, 5, 1.0, 1.1, 1.15, ['caster', 'evasive']),
  E('lucid_mirror', 'dreamveil', 68, 11, 13, 0.8, 1.3, 1.2, ['armored', 'evasive']),
  E('nightmare_steed', 'dreamveil', 47, 13, 5, 1.2, 1.2, 1.15, ['swift', 'brute']),
  E('veil_weaver', 'dreamveil', 40, 13, 4, 0.9, 1.3, 1.4, ['caster']),
  E('the_dreamer', 'dreamveil', 440, 17, 13, 0.82, 7.6, 10.2, ['caster', 'regenerator', 'brute'], true),

  // -- Aether Throne ------------------------------------------------------
  E('void_reaver', 'throne', 45, 11, 6, 0.95, 1.1, 1.15, ['caster']),
  E('fallen_seraph', 'throne', 56, 11, 10, 0.9, 1.3, 1.3, ['armored', 'evasive']),
  E('chaos_hound', 'throne', 36, 12, 4, 1.25, 1.15, 1.1, ['swift', 'brute']),
  E('star_devourer', 'throne', 51, 12, 5, 0.85, 1.35, 1.4, ['caster', 'regenerator']),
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
