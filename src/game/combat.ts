/**
 * The combat simulation.
 *
 * Runs on a fixed 100 ms tick and mutates `GameState` directly. Rendering
 * never drives it, which is what lets the exact same code fast-forward an
 * offline stretch: `Simulation.advance(ms)` and the equivalent stretch of live
 * play produce the same save.
 *
 * Fights are against a *pack* rather than a single enemy. The hero focuses the
 * front one; cleaves, elemental spread and thorns reach the rest. Packs are
 * what make the kill counter move at the rate an idle game wants, and they are
 * what gives area effects something to be good at.
 *
 * Every tick returns the events it produced. The renderer turns those into hit
 * flashes and floating numbers; nothing in here knows a screen exists.
 */

import type { Rng } from '../core/rng';
import { clamp } from '../core/format';
import { type EnemyDef, TRAIT_EFFECTS, bossOfZone, enemiesOfZone } from '../data/enemies';
import {
  type ZoneDef, ZONES, enemyLevel, isRunComplete, levelScale, nextZoneId, powerCurve,
  zoneArt, zoneById, zoneIndex,
} from '../data/zones';
import { type SpellElement, TALENT_BY_ID, talentCooldown, talentScale } from '../data/skills';
import {
  BASE_BY_ID, type EquipSlot, type Item, RARITY_INDEX, itemScore, sellValue,
} from '../data/items';
import {
  type BuffInstance, type Derived, MAX_LEVEL, deriveStats, talentPointsFor, xpToNext,
} from './character';
import { type Drop, type LootContext, rollDrop } from './loot';
import { INVENTORY_CAP, type GameState, makeUidFactory } from './state';

export const TICK_MS = 100;

/** How long the hero stays down after dying. */
const DEATH_DOWNTIME = 2500;
/**
 * Deaths on one stage before the run backs off to an easier one.
 *
 * Two rather than three: an idle player is not watching, and a character
 * grinding a stage it cannot win is the one failure mode that turns hours of
 * unattended play into nothing.
 */
const DEATHS_BEFORE_RETREAT = 2;

/**
 * Armour constant. Mitigation is `armor / (armor + ARMOR_K * powerCurve(level))`;
 * the denominator has to ride the same curve as armour itself, or exponential
 * armour drives mitigation to 100% by the mid game and every hit on both sides
 * floors at 1 damage.
 */
export const ARMOR_K = 34;

/** Largest pack the stage can hold; the renderer draws up to this many. */
export const MAX_PACK = 3;

/**
 * Pause between clearing a pack and meeting the next one.
 *
 * Without it the next enemy appears on the same tick the last one dies, and
 * the run reads as standing in one spot while the world hands you monsters.
 * A short walk between fights is what makes a zone feel like a journey - and
 * it is the only time the walk animation gets to play.
 */
const TRAVEL_MS = 900;

/** How long a burn, chill or shock lasts. */
const AILMENT_MS = 4000;

/** How often damage over time is reported to the renderer. */
const DOT_REPORT_MS = 500;

/** How each spell element reads in the damage numbers. */
const SPELL_FLAVOR: Record<SpellElement, DamageFlavor> = {
  fire: 'burn', cold: 'frost', lightning: 'shock', arcane: 'shock', void: 'execute',
};

export interface Ailments {
  /** Remaining burn damage per second, and time left. */
  burn: number;
  burnMs: number;
  /** Fraction the target's attack speed is reduced by, and time left. */
  chill: number;
  chillMs: number;
}

export interface EnemyInstance {
  def: EnemyDef;
  level: number;
  hp: number;
  maxHp: number;
  attack: number;
  armor: number;
  interval: number;
  cooldown: number;
  dodge: number;
  armorPierce: number;
  regenPerSec: number;
  boss: boolean;
  bleeds: { perSecond: number; remaining: number }[];
  ailments: Ailments;
  /**
   * Damage over time waiting to be reported.
   *
   * Burns and bleeds are applied every 100 ms tick, which is right for the
   * simulation and wrong for the screen: ten labels a second on one enemy is a
   * smear, not a number. The damage lands as it always did; only the telling
   * of it is gathered up.
   */
  dotDamage: number;
  dotMs: number;
  /** Slot in the pack, 0 = front. Used by the renderer for placement. */
  slot: number;
}

/**
 * Damage after armour.
 *
 * Module level and exported on purpose: anything in the game that resolves a
 * fight - the live simulation, the balance tool, a dungeon run - has to use
 * this exact curve, or the numbers a player is shown in one place stop
 * predicting what happens in another.
 */
export function mitigate(damage: number, armor: number, level: number, pierce = 0): number {
  const effective = armor * (1 - clamp(pierce, 0, 0.95));
  const reduction = effective / (effective + ARMOR_K * powerCurve(Math.max(1, level)));
  return Math.max(1, damage * (1 - reduction));
}

export type DamageFlavor =
  | 'hit' | 'crit' | 'double' | 'execute' | 'burn' | 'frost' | 'shock' | 'bleed' | 'thorns';

export type CombatEvent =
  | { t: 'heroHit'; damage: number; flavor: DamageFlavor; killed: boolean; slot: number }
  | { t: 'enemyHit'; damage: number; dodged: boolean; blocked: boolean; slot: number }
  | { t: 'skill'; id: string; damage: number; heal: number }
  | { t: 'kill'; enemyId: string; boss: boolean; drop: Drop; slot: number }
  | { t: 'spawn'; enemyIds: string[]; boss: boolean }
  | { t: 'heroDeath' }
  | { t: 'revive' }
  | { t: 'levelUp'; level: number; points: number }
  | { t: 'stageUp'; zone: string; stage: number }
  | { t: 'zoneUnlocked'; zone: string }
  | { t: 'zoneCleared'; zone: string; runComplete: boolean }
  | { t: 'travel'; zone: string }
  | { t: 'loot'; item: Item; autoSold: boolean; autoEquipped: boolean }
  | { t: 'lifesteal'; amount: number };

export interface CombatSnapshot {
  enemies: EnemyInstance[];
  heroHp: number;
  heroMaxHp: number;
  dead: boolean;
  deathTimer: number;
  derived: Derived;
  buffs: BuffInstance[];
  cooldowns: Record<string, number>;
}

export class Simulation {
  readonly state: GameState;
  private rng: Rng;
  private loot: LootContext;

  enemies: EnemyInstance[] = [];
  cooldowns: Record<string, number> = {};

  private heroCooldown = 0;
  private travelTimer = 0;
  private deathTimer = 0;
  private stageDeaths = 0;
  private regenCarry = 0;
  private derivedCache: Derived | null = null;
  private clock = 0;

  constructor(state: GameState, rng: Rng) {
    this.state = state;
    this.rng = rng;
    this.loot = { rng, nextUid: makeUidFactory(state) };
    this.clock = state.playtimeMs;
    state.buffs = state.buffs.filter((b) => b.expiresAt > this.clock);
    if (state.hero.hp <= 0) state.hero.hp = this.derived.maxHp;
  }

  // -- derived sheet -----------------------------------------------------
  get derived(): Derived {
    if (!this.derivedCache) {
      this.derivedCache = deriveStats(this.state, this.state.buffs, this.clock);
    }
    return this.derivedCache;
  }

  invalidate(): void {
    this.derivedCache = null;
  }

  /** The focused enemy, or null when the pack is empty. */
  get enemy(): EnemyInstance | null {
    return this.enemies[0] ?? null;
  }

  get zone(): ZoneDef {
    return zoneById(this.state.progress.zone) ?? ZONES[0];
  }

  snapshot(): CombatSnapshot {
    const d = this.derived;
    return {
      enemies: this.enemies,
      heroHp: this.state.hero.hp,
      heroMaxHp: d.maxHp,
      dead: this.deathTimer > 0,
      deathTimer: this.deathTimer,
      derived: d,
      buffs: this.state.buffs,
      cooldowns: this.cooldowns,
    };
  }

  // -- spawning ----------------------------------------------------------
  private makeEnemy(def: EnemyDef, level: number, slot: number): EnemyInstance {
    const scale = levelScale(level);
    let hp = def.hp * scale;
    let attack = def.attack * scale;
    let armor = def.armor * scale * 0.5;
    let speed = def.speed;
    let dodge = 0;
    let armorPierce = 0;
    let regenPerSec = 0;

    for (const trait of def.traits ?? []) {
      const fx = TRAIT_EFFECTS[trait];
      if (fx.hp) hp *= fx.hp;
      if (fx.attack) attack *= fx.attack;
      if (fx.armor) armor *= fx.armor;
      if (fx.speed) speed *= fx.speed;
      if (fx.dodge) dodge += fx.dodge;
      if (fx.armorPierce) armorPierce += fx.armorPierce;
      if (fx.regenPerSec) regenPerSec += fx.regenPerSec;
    }

    return {
      def, level, hp, maxHp: hp, attack, armor,
      interval: 1 / Math.max(0.1, speed),
      cooldown: 1 / Math.max(0.1, speed),
      dodge, armorPierce, regenPerSec, boss: def.boss,
      bleeds: [],
      ailments: { burn: 0, burnMs: 0, chill: 0, chillMs: 0 },
      dotDamage: 0, dotMs: 0,
      slot,
    };
  }

  /**
   * How many enemies show up at once.
   *
   * Grows with zone depth so the early game stays legible while later zones
   * feel like a crowd, and is always 1 for a boss - a boss fight is a duel.
   */
  private packSize(zone: ZoneDef): number {
    const depth = zoneIndex(zone.id);
    if (depth <= 0) return this.rng.chance(0.35) ? 2 : 1;
    if (depth <= 2) return this.rng.weighted([[1, 30], [2, 55], [3, 15]]);
    return this.rng.weighted([[1, 15], [2, 45], [3, 40]]);
  }

  spawn(events: CombatEvent[]): void {
    const zone = this.zone;
    const progress = this.state.progress;
    const level = enemyLevel(zone, progress.stage);

    if (progress.bossActive) {
      this.enemies = [this.makeEnemy(bossOfZone(zoneArt(zone.id)), level + 2, 0)];
    } else {
      // Generated chapters borrow an authored zone's roster and backdrop, so a
      // chapter forty is a real place with real monsters in it rather than a
      // number with nothing to draw.
      const pool = enemiesOfZone(zoneArt(zone.id));
      const count = Math.min(MAX_PACK, this.packSize(zone));
      this.enemies = Array.from({ length: count }, (_, i) =>
        this.makeEnemy(this.rng.pick(pool), level, i));
    }
    events.push({
      t: 'spawn',
      enemyIds: this.enemies.map((e) => e.def.id),
      boss: this.enemies[0]?.boss ?? false,
    });
  }

  // -- the tick ----------------------------------------------------------
  tick(events: CombatEvent[] = []): CombatEvent[] {
    const dt = TICK_MS / 1000;
    this.clock += TICK_MS;
    this.state.playtimeMs += TICK_MS;

    const before = this.state.buffs.length;
    this.state.buffs = this.state.buffs.filter((b) => b.expiresAt > this.clock);
    if (this.state.buffs.length !== before) this.invalidate();

    const d = this.derived;

    if (this.deathTimer > 0) {
      this.deathTimer -= TICK_MS;
      if (this.deathTimer <= 0) {
        this.state.hero.hp = d.maxHp;
        this.deathTimer = 0;
        events.push({ t: 'revive' });
      }
      return events;
    }

    this.regenCarry += d.hpRegen * dt;
    if (this.regenCarry >= 1 && this.state.hero.hp < d.maxHp) {
      const healed = Math.min(Math.floor(this.regenCarry), d.maxHp - this.state.hero.hp);
      this.state.hero.hp += healed;
      this.regenCarry -= Math.floor(this.regenCarry);
    }

    if (!this.enemies.length) {
      this.travelTimer -= TICK_MS;
      if (this.travelTimer > 0) return events;
      this.spawn(events);
    }
    if (!this.enemies.length) return events;

    this.tickEnemyState(dt, events);
    if (!this.enemies.length) return events;

    this.tickTalents(dt, events);
    if (!this.enemies.length) return events;

    // -- hero swing ------------------------------------------------------
    this.heroCooldown -= dt;
    if (this.heroCooldown <= 0 && this.enemies.length) {
      this.heroCooldown += d.attackInterval;
      this.heroAttack(d, events);
    }

    // -- enemy swings ----------------------------------------------------
    for (const enemy of [...this.enemies]) {
      const chill = enemy.ailments.chillMs > 0 ? enemy.ailments.chill : 0;
      enemy.cooldown -= dt * (1 - chill);
      if (enemy.cooldown <= 0) {
        enemy.cooldown += enemy.interval;
        this.enemyAttack(enemy, d, events);
        if (this.deathTimer > 0) break;
      }
    }
    return events;
  }

  /** Regeneration, bleeds and elemental ailments, for every enemy in the pack. */
  private tickEnemyState(dt: number, events: CombatEvent[]): void {
    for (const enemy of [...this.enemies]) {
      if (enemy.hp <= 0) continue;

      if (enemy.regenPerSec > 0) {
        enemy.hp = Math.min(enemy.maxHp, enemy.hp + enemy.maxHp * enemy.regenPerSec * dt);
      }

      let total = 0;
      for (const bleed of enemy.bleeds) {
        const step = Math.min(dt, bleed.remaining);
        total += bleed.perSecond * step;
        bleed.remaining -= step;
      }
      enemy.bleeds = enemy.bleeds.filter((b) => b.remaining > 0);

      if (enemy.ailments.burnMs > 0) {
        total += enemy.ailments.burn * dt;
        enemy.ailments.burnMs -= dt * 1000;
      }
      if (enemy.ailments.chillMs > 0) enemy.ailments.chillMs -= dt * 1000;

      if (total >= 1) {
        const dealt = Math.round(total);
        enemy.hp -= dealt;
        enemy.dotDamage += dealt;
      }
      enemy.dotMs += dt * 1000;

      // Report the tally twice a second, or at once if it was the killing
      // blow - a death has to be announced on the tick it happens.
      if (enemy.dotDamage > 0 && (enemy.dotMs >= DOT_REPORT_MS || enemy.hp <= 0)) {
        events.push({
          t: 'heroHit', damage: enemy.dotDamage,
          flavor: enemy.ailments.burnMs > 0 ? 'burn' : 'bleed',
          killed: enemy.hp <= 0, slot: enemy.slot,
        });
        enemy.dotDamage = 0;
        enemy.dotMs = 0;
      }
      if (enemy.hp <= 0) this.onEnemyKilled(enemy, this.derived, events);
    }
  }

  // -- attacks -----------------------------------------------------------
  private heroAttack(d: Derived, events: CombatEvent[]): void {
    this.swing(d, events, false);
    // A double strike is a second full swing, which is why attack speed and
    // it multiply rather than add.
    if (this.enemies.length && this.rng.chance(d.doubleStrike)) {
      this.swing(d, events, true);
    }
  }

  private swing(d: Derived, events: CombatEvent[], isDouble: boolean): void {
    const target = this.enemies[0];
    if (!target) return;

    if (this.rng.chance(target.dodge)) {
      events.push({ t: 'heroHit', damage: 0, flavor: 'hit', killed: false, slot: target.slot });
      return;
    }

    const crit = this.rng.chance(d.critChance);
    let damage = d.attack * this.rng.range(0.9, 1.12);
    if (crit) damage *= d.critDamage;
    if (target.boss) damage *= 1 + d.bossDamage;
    damage = mitigate(damage, target.armor, target.level, d.armorPen);

    const flavor: DamageFlavor = crit ? 'crit' : isDouble ? 'double' : 'hit';
    this.hit(target, damage, d, events, flavor);
    if (target.hp > 0) this.applyElements(target, d, events);
  }

  /**
   * Elemental damage riders.
   *
   * Each element earns its place by doing something the others do not: fire
   * burns over time, cold slows the target's swings, lightning arcs to the
   * rest of the pack. That is what makes an elemental build a build rather
   * than three interchangeable damage numbers.
   */
  private applyElements(target: EnemyInstance, d: Derived, events: CombatEvent[]): void {
    if (d.elementalTotal <= 0) return;

    if (d.fireDamage > 0) {
      target.ailments.burn = d.fireDamage * 0.55;
      target.ailments.burnMs = AILMENT_MS;
    }
    if (d.coldDamage > 0) {
      target.ailments.chill = clamp(0.10 + d.coldDamage / (d.attack + 1) * 0.4, 0, 0.45);
      target.ailments.chillMs = AILMENT_MS;
      this.hit(target, mitigate(d.coldDamage, target.armor, target.level, d.armorPen),
               d, events, 'frost');
    }
    if (d.lightningDamage > 0) {
      const arc = mitigate(d.lightningDamage * 0.7, target.armor, target.level, d.armorPen);
      for (const other of [...this.enemies]) {
        if (other === target || other.hp <= 0) continue;
        this.hit(other, arc, d, events, 'shock');
      }
    }
  }

  /** Applies damage to one enemy, handling execute, lifesteal and death. */
  private hit(enemy: EnemyInstance, damage: number, d: Derived,
              events: CombatEvent[], flavor: DamageFlavor): void {
    if (enemy.hp <= 0) return;
    let dealt = Math.max(1, Math.round(damage));
    let finalFlavor = flavor;

    // Execute: below the threshold the enemy simply falls. Bosses are exempt,
    // or the stat would trivialise the fights the game is built around.
    if (!enemy.boss && d.executeThreshold > 0 && enemy.hp - dealt > 0 &&
        enemy.hp - dealt <= enemy.maxHp * d.executeThreshold) {
      dealt = Math.ceil(enemy.hp);
      finalFlavor = 'execute';
    }

    enemy.hp -= dealt;

    if (d.lifesteal > 0 && this.state.hero.hp < d.maxHp) {
      const healed = Math.min(Math.max(1, Math.round(dealt * d.lifesteal)),
                              d.maxHp - this.state.hero.hp);
      if (healed > 0) {
        this.state.hero.hp += healed;
        events.push({ t: 'lifesteal', amount: healed });
      }
    }

    const killed = enemy.hp <= 0;
    events.push({ t: 'heroHit', damage: dealt, flavor: finalFlavor, killed, slot: enemy.slot });
    if (killed) this.onEnemyKilled(enemy, d, events);
  }

  /** Damage spread across the whole pack, used by cleaves and bolts. */
  private hitAll(damage: number, d: Derived, events: CombatEvent[],
                 flavor: DamageFlavor, pierce: number, falloff = 0.6): void {
    for (const [index, enemy] of [...this.enemies].entries()) {
      if (enemy.hp <= 0) continue;
      const scaled = damage * (index === 0 ? 1 : falloff);
      this.hit(enemy, mitigate(scaled, enemy.armor, enemy.level, pierce), d, events, flavor);
    }
  }

  private enemyAttack(enemy: EnemyInstance, d: Derived, events: CombatEvent[]): void {
    if (enemy.hp <= 0) return;

    if (this.rng.chance(d.dodge)) {
      events.push({ t: 'enemyHit', damage: 0, dodged: true, blocked: false, slot: enemy.slot });
      return;
    }
    const blocked = this.rng.chance(d.blockChance);

    let damage = enemy.attack * this.rng.range(0.9, 1.12);
    damage = mitigate(damage, d.armor, this.state.hero.level, enemy.armorPierce);
    damage *= 1 - d.damageReduction;
    if (blocked) damage *= 0.45;

    const dealt = Math.max(1, Math.round(damage));
    this.state.hero.hp -= dealt;
    events.push({ t: 'enemyHit', damage: dealt, dodged: false, blocked, slot: enemy.slot });

    if (d.thorns > 0) {
      this.hit(enemy, d.thorns, d, events, 'thorns');
    }
    if (this.state.hero.hp <= 0) this.onHeroDeath(events);
  }

  // -- talents -----------------------------------------------------------
  private tickTalents(dt: number, events: CombatEvent[]): void {
    for (const [id, remaining] of Object.entries(this.cooldowns)) {
      if (remaining > 0) this.cooldowns[id] = Math.max(0, remaining - dt * 1000);
    }

    for (const [id, rank] of Object.entries(this.state.hero.talents)) {
      const def = TALENT_BY_ID[id];
      if (!def || def.kind !== 'active' || rank <= 0 || !def.effect) continue;
      if ((this.cooldowns[id] ?? 0) > 0) continue;

      if (def.effect.type === 'heal' && this.state.hero.hp >= this.derived.maxHp * 0.85) continue;
      if (!this.enemies.length && def.effect.type !== 'heal') continue;

      this.cast(def.id, rank, events);
      this.cooldowns[id] = talentCooldown(def, rank) * (1 - this.derived.cooldownReduction);
    }
  }

  private cast(id: string, rank: number, events: CombatEvent[]): void {
    const def = TALENT_BY_ID[id];
    const effect = def?.effect;
    if (!effect) return;
    const d = this.derived;
    const scale = talentScale(def, rank) * (1 + d.skillPower);

    switch (effect.type) {
      case 'strike': {
        const target = this.enemies[0];
        if (!target) return;
        const damage = mitigate(d.attack * effect.damageMult * scale,
                                     target.armor, target.level, d.armorPen);
        events.push({ t: 'skill', id, damage: Math.round(damage), heal: 0 });
        this.hit(target, damage, d, events, 'crit');
        break;
      }
      case 'cleave': {
        if (!this.enemies.length) return;
        const raw = d.attack * effect.damageMult * scale;
        events.push({ t: 'skill', id, damage: Math.round(raw), heal: 0 });
        // Half the hit lands up front, the rest bleeds out over four seconds.
        for (const enemy of this.enemies) {
          enemy.bleeds.push({ perSecond: (raw * 0.5) / 4, remaining: 4 });
        }
        this.hitAll(raw, d, events, 'hit', d.armorPen, 0.7);
        break;
      }
      case 'bolt': {
        if (!this.enemies.length) return;
        const raw = d.spellPower * effect.spellMult * scale;
        events.push({ t: 'skill', id, damage: Math.round(raw), heal: 0 });
        // Spells bypass half of enemy armour, which is what keeps an Arcana
        // build viable against the armoured late-game rosters.
        const struck = [...this.enemies];
        this.hitAll(raw, d, events, SPELL_FLAVOR[effect.element],
                    Math.max(0.5, d.armorPen), 0.55);
        this.applySpellElement(struck, effect.element, raw);
        break;
      }
      case 'nova': {
        if (!this.enemies.length) return;
        // A nova trades the focused hit for reaching the whole pack at full
        // strength - the answer to three enemies, where the bolt is the answer
        // to one large one.
        const raw = d.spellPower * effect.spellMult * scale;
        events.push({ t: 'skill', id, damage: Math.round(raw), heal: 0 });
        const struck = [...this.enemies];
        this.hitAll(raw, d, events, SPELL_FLAVOR[effect.element],
                    Math.max(0.5, d.armorPen), 1);
        this.applySpellElement(struck, effect.element, raw);
        break;
      }
      case 'volley': {
        // Several fast weapon hits rather than one big one. It reads
        // differently on screen and it plays differently: each hit rolls crit
        // and lifesteal separately, so a volley is worth more to a build that
        // has invested in either.
        if (!this.enemies.length) return;
        const per = d.attack * effect.damageMult * scale;
        events.push({ t: 'skill', id, damage: Math.round(per * effect.hits), heal: 0 });
        for (let i = 0; i < effect.hits; i++) {
          const target = this.enemies[i % Math.max(1, this.enemies.length)];
          if (!target || target.hp <= 0) continue;
          this.hit(target, mitigate(per, target.armor, target.level, d.armorPen),
                   d, events, i === 0 ? 'crit' : 'hit');
        }
        break;
      }
      case 'drain': {
        // Damage that comes back as health. The only ability in the game that
        // both hurts and heals, which is what makes it the answer to a zone
        // that is killing you slowly rather than quickly.
        const target = this.enemies[0];
        if (!target) return;
        const raw = d.spellPower * effect.spellMult * scale;
        const dealt = mitigate(raw, target.armor, target.level, Math.max(0.5, d.armorPen));
        const healed = Math.min(Math.round(dealt * 0.55), Math.max(0, d.maxHp - this.state.hero.hp));
        this.state.hero.hp += healed;
        events.push({ t: 'skill', id, damage: Math.round(dealt), heal: healed });
        this.hit(target, dealt, d, events, SPELL_FLAVOR[effect.element]);
        this.applySpellElement([target], effect.element, raw);
        break;
      }
      case 'heal': {
        const amount = Math.round(d.maxHp * effect.healPct * scale);
        const healed = Math.min(amount, d.maxHp - this.state.hero.hp);
        this.state.hero.hp += healed;
        events.push({ t: 'skill', id, damage: 0, heal: healed });
        break;
      }
      case 'buff': {
        const stats: Partial<Record<string, number>> = {};
        for (const [key, value] of Object.entries(effect.stats)) {
          stats[key] = (value as number) * scale;
        }
        this.state.buffs = this.state.buffs.filter((b) => b.talentId !== id);
        this.state.buffs.push({
          talentId: id, stats: stats as BuffInstance['stats'],
          expiresAt: this.clock + effect.durationMs,
        });
        this.invalidate();
        events.push({ t: 'skill', id, damage: 0, heal: 0 });
        break;
      }
    }
  }

  /**
   * The rider a spell leaves behind on everything it hit.
   *
   * Deliberately the same two ailments the weapon elements use, at the same
   * strengths, so a fire build reads as one thing whether the fire comes off a
   * sword or out of a hand. Lightning's reach is the nova itself, so it leaves
   * nothing extra behind.
   */
  private applySpellElement(targets: EnemyInstance[], element: SpellElement, raw: number): void {
    if (element === 'fire') {
      for (const enemy of targets) {
        if (enemy.hp <= 0) continue;
        enemy.ailments.burn = Math.max(enemy.ailments.burn, raw * 0.18);
        enemy.ailments.burnMs = AILMENT_MS;
      }
    } else if (element === 'cold') {
      for (const enemy of targets) {
        if (enemy.hp <= 0) continue;
        enemy.ailments.chill = Math.max(enemy.ailments.chill, 0.25);
        enemy.ailments.chillMs = AILMENT_MS;
      }
    }
  }

  // -- outcomes ----------------------------------------------------------
  private onEnemyKilled(enemy: EnemyInstance, d: Derived, events: CombatEvent[]): void {
    const index = this.enemies.indexOf(enemy);
    if (index < 0) return;                    // already resolved this tick
    this.enemies.splice(index, 1);

    const state = this.state;
    const zone = this.zone;
    const progress = state.progress;

    const drop = rollDrop(this.loot, enemy.def, zone, progress.stage, enemy.level, {
      goldFind: d.goldFind,
      magicFind: d.magicFind,
      xpGain: d.xpGain,
    });

    state.gold += drop.gold;
    state.shards += drop.shards;
    state.lifetime.totalGold += drop.gold;
    progress.totalKills++;

    this.grantXp(drop.xp, events);
    for (const item of drop.items) this.acquire(item, events);

    // The slot rides along so the renderer can float the gold and the
    // experience over the body rather than in the middle of the stage.
    events.push({ t: 'kill', enemyId: enemy.def.id, boss: enemy.boss, drop, slot: enemy.slot });

    if (enemy.boss) {
      progress.bossKills++;
      progress.bossActive = false;
      progress.kills = 0;
      this.stageDeaths = 0;
      if (!progress.farming) this.advanceStage(events);
    } else {
      progress.kills++;
      if (progress.kills >= zone.killsPerStage) {
        progress.kills = zone.killsPerStage;
        progress.bossActive = true;
        // The boss arrives alone; anything still standing withdraws with it.
        this.enemies = [];
      }
    }
    if (!this.enemies.length) this.travelTimer = TRAVEL_MS;
  }

  /**
   * Runs one roll against the save's seeded generator and banks the new state.
   *
   * The generator stays private - it is the thing that makes a run
   * reproducible, and a caller that could reach in and draw from it out of
   * band would break offline catch-up agreeing with what happened live. This
   * is the seam anything outside combat uses to roll: hand it a function, get
   * the result, and the seed advances exactly once.
   */
  roll<T>(fn: (rng: Rng) => T): T {
    const result = fn(this.rng);
    this.persistRng();
    return result;
  }

  travelTo(zoneId: string, events: CombatEvent[] = []): boolean {
    const zone = zoneById(zoneId);
    if (!zone || this.state.hero.level < zone.levelReq) return false;

    const progress = this.state.progress;
    progress.zone = zone.id;
    progress.stage = 1;
    progress.kills = 0;
    progress.bossActive = false;
    this.stageDeaths = 0;
    this.enemies = [];
    this.travelTimer = TRAVEL_MS;

    if (zoneIndex(zone.id) > zoneIndex(progress.highestZone)) {
      progress.highestZone = zone.id;
      progress.highestStage = 1;
    }
    events.push({ t: 'travel', zone: zone.id });
    return true;
  }

  /**
   * The next place to walk to, authored or generated.
   *
   * Past the last written zone this keeps returning chapters, which is what
   * makes the ladder endless: there is always somewhere the road goes, and the
   * only thing that stops it is the level requirement the player has not met
   * yet.
   */
  nextZone(): ZoneDef | null {
    const next = zoneById(nextZoneId(this.state.progress.zone));
    return next && this.state.hero.level >= next.levelReq ? next : null;
  }

  private advanceStage(events: CombatEvent[]): void {
    const progress = this.state.progress;
    const zone = this.zone;

    if (progress.stage >= zone.stages) {
      const complete = isRunComplete(zone.id, progress.stage);
      events.push({ t: 'zoneCleared', zone: zone.id, runComplete: complete });
      const next = this.nextZone();
      // The epilogue plays once, at the end of the written road; travelling on
      // past it into the endless chapters is not blocked by it.
      if (next && this.state.settings.autoTravel) this.travelTo(next.id, events);
      return;
    }
    progress.stage++;

    const zi = zoneIndex(zone.id);
    if (zoneIndex(progress.highestZone) < zi ||
        (progress.highestZone === zone.id && progress.stage > progress.highestStage)) {
      progress.highestZone = zone.id;
      progress.highestStage = progress.stage;
    }
    events.push({ t: 'stageUp', zone: zone.id, stage: progress.stage });

    const next = ZONES[zi + 1];
    if (next && progress.stage >= zone.stages && this.state.hero.level >= next.levelReq) {
      events.push({ t: 'zoneUnlocked', zone: next.id });
    }
  }

  private onHeroDeath(events: CombatEvent[]): void {
    const state = this.state;
    state.hero.hp = 0;
    state.lifetime.deaths++;
    this.deathTimer = DEATH_DOWNTIME;
    this.travelTimer = TRAVEL_MS;
    this.enemies = [];
    state.progress.kills = 0;
    state.progress.bossActive = false;
    this.stageDeaths++;
    events.push({ t: 'heroDeath' });

    if (this.stageDeaths >= DEATHS_BEFORE_RETREAT && state.progress.stage > 1) {
      state.progress.stage--;
      this.stageDeaths = 0;
      events.push({ t: 'stageUp', zone: state.progress.zone, stage: state.progress.stage });
    }
  }

  grantXp(amount: number, events: CombatEvent[]): void {
    const hero = this.state.hero;
    hero.xp += amount;
    this.state.lifetime.totalXp += amount;
    if (hero.level >= MAX_LEVEL) {
      hero.xp = 0;
      return;
    }

    let guard = 0;
    while (hero.level < MAX_LEVEL && hero.xp >= xpToNext(hero.level) && guard++ < 500) {
      hero.xp -= xpToNext(hero.level);
      hero.level++;
      const points = talentPointsFor(hero.level);
      hero.talentPoints += points;
      this.invalidate();
      hero.hp = this.derived.maxHp;
      events.push({ t: 'levelUp', level: hero.level, points });
    }
  }

  // -- loot handling -----------------------------------------------------
  acquire(item: Item, events: CombatEvent[]): void {
    const state = this.state;
    state.lifetime.itemsFound++;
    if (RARITY_INDEX[item.rarity] >= RARITY_INDEX.rare) state.lifetime.rareFinds++;

    const score = itemScore(item);
    if (score > state.lifetime.bestItemScore) {
      state.lifetime.bestItemScore = score;
      state.lifetime.bestItemUid = item.uid;
    }

    if (state.settings.autoEquip && this.tryAutoEquip(item)) {
      events.push({ t: 'loot', item, autoSold: false, autoEquipped: true });
      this.invalidate();
      return;
    }

    const threshold = state.settings.autoSell;
    const overCap = state.inventory.length >= INVENTORY_CAP;
    // Sets and uniques are build pieces, never vendor trash - auto-sell must
    // not quietly destroy the thing the player is collecting.
    const protectedItem = !!item.set || !!item.unique;
    if (!protectedItem &&
        ((threshold && RARITY_INDEX[item.rarity] <= RARITY_INDEX[threshold]) || overCap)) {
      state.gold += sellValue(item);
      state.lifetime.itemsSold++;
      events.push({ t: 'loot', item, autoSold: true, autoEquipped: false });
      return;
    }
    if (overCap) {
      state.gold += sellValue(item);
      state.lifetime.itemsSold++;
      events.push({ t: 'loot', item, autoSold: true, autoEquipped: false });
      return;
    }

    state.inventory.push(item);
    events.push({ t: 'loot', item, autoSold: false, autoEquipped: false });
  }

  private tryAutoEquip(item: Item): boolean {
    const slots = equipSlotsFor(item);
    if (!slots.length) return false;

    const empty = slots.find((s) => !this.state.equipment[s]);
    const target = empty ?? slots.reduce((worst, s) => {
      const a = this.state.equipment[s];
      const b = this.state.equipment[worst];
      if (!a) return s;
      if (!b) return worst;
      return itemScore(a) < itemScore(b) ? s : worst;
    }, slots[0]);

    const current = this.state.equipment[target];
    if (current && itemScore(current) >= itemScore(item)) return false;
    // Never trade a worn set piece for a marginally better loose one; the set
    // bonus it is holding up does not show in a per-item score.
    if (current?.set && !item.set && itemScore(item) < itemScore(current) * 1.4) return false;

    this.state.equipment[target] = item;
    if (current) {
      if (this.state.inventory.length < INVENTORY_CAP) {
        this.state.inventory.push(current);
      } else {
        this.state.gold += sellValue(current);
        this.state.lifetime.itemsSold++;
      }
    }
    return true;
  }

  persistRng(): void {
    this.state.rngState = this.rng.state;
  }

  advance(ms: number, maxTicks = 300_000): { events: CombatEvent[]; ticks: number } {
    const ticks = Math.min(Math.floor(ms / TICK_MS), maxTicks);
    const events: CombatEvent[] = [];
    for (let i = 0; i < ticks; i++) this.tick(events);
    return { events, ticks };
  }
}

/** Equipment slots an item may occupy, in preference order. */
export function equipSlotsFor(item: Item): EquipSlot[] {
  const base = BASE_BY_ID[item.base];
  if (!base) return [];
  if (base.slot === 'ring') return ['ring1', 'ring2'];
  return [base.slot];
}
