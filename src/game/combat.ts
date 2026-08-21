/**
 * The combat simulation.
 *
 * Runs on a fixed 100 ms tick and mutates `GameState` directly. Rendering
 * never drives it, which is what lets the exact same code fast-forward an
 * offline stretch: `Simulation.advance(ms)` and eight hours of real play
 * produce the same save.
 *
 * Every tick returns the events it produced. The renderer turns those into
 * hit flashes and floating numbers; nothing in here knows a screen exists.
 */

import type { Rng } from '../core/rng';

import { type EnemyDef, TRAIT_EFFECTS, bossOfZone, enemiesOfZone } from '../data/enemies';
import {
  ZONE_BY_ID, type ZoneDef, ZONES, enemyLevel, isRunComplete, levelScale, powerCurve, zoneIndex,
} from '../data/zones';
import { TALENT_BY_ID, talentCooldown, talentScale } from '../data/skills';
import { BASE_BY_ID, type EquipSlot, type Item, RARITY_INDEX, itemScore, sellValue } from '../data/items';
import type { Stats } from '../data/stats';
import { type BuffInstance, type Derived, MAX_LEVEL, deriveStats, talentPointsFor, xpToNext } from './character';
import { type Drop, type LootContext, rollDrop } from './loot';
import { INVENTORY_CAP, type GameState, makeUidFactory } from './state';

export const TICK_MS = 100;

/** How long the hero stays down after dying, in ms. */
const DEATH_DOWNTIME = 3000;
/** Deaths on one stage before the run backs off to an easier one. */
const DEATHS_BEFORE_RETREAT = 3;
/**
 * Armour constant.
 *
 * Mitigation is `armor / (armor + ARMOR_K * powerCurve(level))`. The
 * denominator has to ride the same curve as armour itself - with a linear
 * denominator, exponentially-scaling armour drives mitigation to 100% by the
 * mid game and every hit on both sides floors at 1 damage.
 *
 * At the value below, a character in full rare gear sits around 35%
 * mitigation at any level, which is the number the whole difficulty curve is
 * balanced against.
 */
const ARMOR_K = 34;

export interface EnemyInstance {
  def: EnemyDef;
  level: number;
  hp: number;
  maxHp: number;
  attack: number;
  armor: number;
  /** Seconds between its attacks. */
  interval: number;
  cooldown: number;
  dodge: number;
  armorPierce: number;
  regenPerSec: number;
  boss: boolean;
  /** Active damage-over-time stacks, applied once per tick. */
  bleeds: { perSecond: number; remaining: number }[];
}

export type CombatEvent =
  | { t: 'heroHit'; damage: number; crit: boolean; killed: boolean }
  | { t: 'enemyHit'; damage: number; dodged: boolean; blocked: boolean }
  | { t: 'skill'; id: string; damage: number; heal: number }
  | { t: 'kill'; enemyId: string; boss: boolean; drop: Drop }
  | { t: 'spawn'; enemyId: string; boss: boolean }
  | { t: 'heroDeath' }
  | { t: 'revive' }
  | { t: 'levelUp'; level: number; points: number }
  | { t: 'stageUp'; zone: string; stage: number }
  | { t: 'zoneUnlocked'; zone: string }
  | { t: 'zoneCleared'; zone: string; runComplete: boolean }
  | { t: 'travel'; zone: string }
  | { t: 'loot'; item: Item; autoSold: boolean; autoEquipped: boolean }
  | { t: 'lifesteal'; amount: number };

/** Everything the UI needs to draw the current fight, recomputed per frame. */
export interface CombatSnapshot {
  enemy: EnemyInstance | null;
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

  enemy: EnemyInstance | null = null;
  /** Remaining cooldown per active talent, in ms. */
  cooldowns: Record<string, number> = {};

  private heroCooldown = 0;
  private deathTimer = 0;
  private stageDeaths = 0;
  private regenCarry = 0;
  /** Cached derived sheet; invalidated whenever gear, talents or buffs move. */
  private derivedCache: Derived | null = null;
  /**
   * Simulation clock, in ms. Seeded from the save's playtime rather than zero
   * so buff expiry survives a reload; a fresh `Simulation` is built on every
   * load and on every return from the background.
   */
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

  /** Call after anything that can change the hero's stats. */
  invalidate(): void {
    this.derivedCache = null;
  }

  get zone(): ZoneDef {
    return ZONE_BY_ID[this.state.progress.zone] ?? ZONES[0];
  }

  snapshot(): CombatSnapshot {
    const d = this.derived;
    return {
      enemy: this.enemy,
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
  private makeEnemy(def: EnemyDef, level: number): EnemyInstance {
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
      dodge, armorPierce, regenPerSec, boss: def.boss, bleeds: [],
    };
  }

  spawn(events: CombatEvent[]): void {
    const zone = this.zone;
    const progress = this.state.progress;
    const level = enemyLevel(zone, progress.stage);

    if (progress.bossActive) {
      this.enemy = this.makeEnemy(bossOfZone(zone.id), level + 2);
    } else {
      const pool = enemiesOfZone(zone.id);
      this.enemy = this.makeEnemy(this.rng.pick(pool), level);
    }
    events.push({ t: 'spawn', enemyId: this.enemy.def.id, boss: this.enemy.boss });
  }

  // -- the tick ----------------------------------------------------------
  /** Advances one fixed step. Returns the events produced. */
  tick(events: CombatEvent[] = []): CombatEvent[] {
    const dt = TICK_MS / 1000;
    this.clock += TICK_MS;
    this.state.playtimeMs += TICK_MS;

    // buffs expire first so the derived sheet is correct for this whole tick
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

    // out-of-combat and in-combat regen both run; it is the only sustain a
    // character without lifesteal has.
    this.regenCarry += d.hpRegen * dt;
    if (this.regenCarry >= 1 && this.state.hero.hp < d.maxHp) {
      const healed = Math.min(Math.floor(this.regenCarry), d.maxHp - this.state.hero.hp);
      this.state.hero.hp += healed;
      this.regenCarry -= Math.floor(this.regenCarry);
    }

    if (!this.enemy) this.spawn(events);
    const enemy = this.enemy;
    if (!enemy) return events;

    if (enemy.regenPerSec > 0 && enemy.hp > 0) {
      enemy.hp = Math.min(enemy.maxHp, enemy.hp + enemy.maxHp * enemy.regenPerSec * dt);
    }

    this.tickBleeds(enemy, dt, events);
    if (!this.enemy) return events;   // bleed finished it off

    this.tickTalents(dt, events);
    if (!this.enemy) return events;   // a skill may have finished the enemy

    // -- hero swing ------------------------------------------------------
    this.heroCooldown -= dt;
    if (this.heroCooldown <= 0 && this.enemy) {
      this.heroCooldown += d.attackInterval;
      this.heroAttack(d, events);
    }

    // -- enemy swing -----------------------------------------------------
    if (this.enemy) {
      enemy.cooldown -= dt;
      if (enemy.cooldown <= 0) {
        enemy.cooldown += enemy.interval;
        this.enemyAttack(enemy, d, events);
      }
    }
    return events;
  }

  /** Applies every bleed stack for one step and drops the expired ones. */
  private tickBleeds(enemy: EnemyInstance, dt: number, events: CombatEvent[]): void {
    if (!enemy.bleeds.length) return;
    let total = 0;
    for (const bleed of enemy.bleeds) {
      const step = Math.min(dt, bleed.remaining);
      total += bleed.perSecond * step;
      bleed.remaining -= step;
    }
    enemy.bleeds = enemy.bleeds.filter((b) => b.remaining > 0);
    if (total < 1) return;

    const dealt = Math.round(total);
    enemy.hp -= dealt;
    events.push({ t: 'heroHit', damage: dealt, crit: false, killed: enemy.hp <= 0 });
    if (enemy.hp <= 0) this.onEnemyKilled(enemy, this.derived, events);
  }

  // -- attacks -----------------------------------------------------------
  private mitigate(damage: number, armor: number, level: number, pierce = 0): number {
    const effective = armor * (1 - pierce);
    const reduction = effective / (effective + ARMOR_K * powerCurve(Math.max(1, level)));
    return Math.max(1, damage * (1 - reduction));
  }

  private heroAttack(d: Derived, events: CombatEvent[]): void {
    const enemy = this.enemy;
    if (!enemy) return;

    if (this.rng.chance(enemy.dodge)) {
      events.push({ t: 'heroHit', damage: 0, crit: false, killed: false });
      return;
    }

    const crit = this.rng.chance(d.critChance);
    let damage = d.attack * this.rng.range(0.9, 1.12);
    if (crit) damage *= d.critDamage;
    damage = this.mitigate(damage, enemy.armor, enemy.level);
    this.dealDamage(damage, d, events, crit);
  }

  /** Applies damage to the current enemy, handling lifesteal and death. */
  private dealDamage(damage: number, d: Derived, events: CombatEvent[], crit = false): void {
    const enemy = this.enemy;
    if (!enemy) return;

    const dealt = Math.max(1, Math.round(damage));
    enemy.hp -= dealt;

    if (d.lifesteal > 0 && this.state.hero.hp < d.maxHp) {
      const healed = Math.min(Math.max(1, Math.round(dealt * d.lifesteal)), d.maxHp - this.state.hero.hp);
      if (healed > 0) {
        this.state.hero.hp += healed;
        events.push({ t: 'lifesteal', amount: healed });
      }
    }

    const killed = enemy.hp <= 0;
    events.push({ t: 'heroHit', damage: dealt, crit, killed });
    if (killed) this.onEnemyKilled(enemy, d, events);
  }

  private enemyAttack(enemy: EnemyInstance, d: Derived, events: CombatEvent[]): void {
    if (this.rng.chance(d.dodge)) {
      events.push({ t: 'enemyHit', damage: 0, dodged: true, blocked: false });
      return;
    }
    const blocked = this.rng.chance(d.blockChance);

    let damage = enemy.attack * this.rng.range(0.9, 1.12);
    damage = this.mitigate(damage, d.armor, this.state.hero.level, enemy.armorPierce);
    damage *= 1 - d.damageReduction;
    if (blocked) damage *= 0.45;

    const dealt = Math.max(1, Math.round(damage));
    this.state.hero.hp -= dealt;
    events.push({ t: 'enemyHit', damage: dealt, dodged: false, blocked });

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

      // Never open with a heal at full health or a buff with no target.
      if (def.effect.type === 'heal' && this.state.hero.hp >= this.derived.maxHp * 0.85) continue;
      if (!this.enemy && def.effect.type !== 'heal') continue;

      this.cast(def.id, rank, events);
      this.cooldowns[id] = talentCooldown(def, rank);
    }
  }

  private cast(id: string, rank: number, events: CombatEvent[]): void {
    const def = TALENT_BY_ID[id];
    const effect = def?.effect;
    if (!effect) return;
    const d = this.derived;
    const scale = talentScale(def, rank);

    switch (effect.type) {
      case 'strike': {
        const enemy = this.enemy;
        if (!enemy) return;
        const damage = this.mitigate(d.attack * effect.damageMult * scale, enemy.armor, enemy.level);
        events.push({ t: 'skill', id, damage: Math.round(damage), heal: 0 });
        this.dealDamage(damage, d, events, false);
        break;
      }
      case 'cleave': {
        const enemy = this.enemy;
        if (!enemy) return;
        const damage = this.mitigate(d.attack * effect.damageMult * scale, enemy.armor, enemy.level);
        // Half the hit lands up front, the rest bleeds out over 4s. Against a
        // boss that is a damage gain; against trash the target dies first.
        enemy.bleeds.push({ perSecond: (damage * 0.9) / 4, remaining: 4 });
        events.push({ t: 'skill', id, damage: Math.round(damage), heal: 0 });
        this.dealDamage(damage, d, events, false);
        break;
      }
      case 'bolt': {
        const enemy = this.enemy;
        if (!enemy) return;
        // Spells bypass half of enemy armour, which is what makes Intellect
        // builds viable against the armoured late-game enemies.
        let damage = d.spellPower * effect.spellMult * scale;
        damage = this.mitigate(damage, enemy.armor, enemy.level, 0.5);
        events.push({ t: 'skill', id, damage: Math.round(damage), heal: 0 });
        this.dealDamage(damage, d, events, false);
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
        const stats: Partial<Stats> = {};
        for (const [key, value] of Object.entries(effect.stats) as [keyof Stats, number][]) {
          stats[key] = value * scale;
        }
        this.state.buffs = this.state.buffs.filter((b) => b.talentId !== id);
        this.state.buffs.push({ talentId: id, stats, expiresAt: this.clock + effect.durationMs });
        this.invalidate();
        events.push({ t: 'skill', id, damage: 0, heal: 0 });
        break;
      }
    }
  }

  // -- outcomes ----------------------------------------------------------
  private onEnemyKilled(enemy: EnemyInstance, d: Derived, events: CombatEvent[]): void {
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

    events.push({ t: 'kill', enemyId: enemy.def.id, boss: enemy.boss, drop });
    this.enemy = null;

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
      }
    }
  }

  /**
   * Moves the run to another zone, resetting stage progress.
   *
   * Refuses zones the character has not unlocked, so a stale UI or a hand-
   * edited save cannot drop a level-3 character into the endgame.
   */
  travelTo(zoneId: string, events: CombatEvent[] = []): boolean {
    const zone = ZONE_BY_ID[zoneId];
    if (!zone || this.state.hero.level < zone.levelReq) return false;

    const progress = this.state.progress;
    progress.zone = zone.id;
    progress.stage = 1;
    progress.kills = 0;
    progress.bossActive = false;
    this.stageDeaths = 0;
    this.enemy = null;

    if (zoneIndex(zone.id) > zoneIndex(progress.highestZone)) {
      progress.highestZone = zone.id;
      progress.highestStage = 1;
    }
    events.push({ t: 'travel', zone: zone.id });
    return true;
  }

  /** The next zone in order, if the character has earned it. */
  nextZone(): ZoneDef | null {
    const next = ZONES[zoneIndex(this.state.progress.zone) + 1];
    return next && this.state.hero.level >= next.levelReq ? next : null;
  }

  private advanceStage(events: CombatEvent[]): void {
    const progress = this.state.progress;
    const zone = this.zone;

    if (progress.stage >= zone.stages) {
      const complete = isRunComplete(zone.id, progress.stage);
      events.push({ t: 'zoneCleared', zone: zone.id, runComplete: complete });

      // An idle game has to keep moving on its own. With auto-travel on (the
      // default) a cleared zone hands the run straight to the next one;
      // otherwise the run farms this stage until the player chooses.
      const next = this.nextZone();
      if (!complete && next && this.state.settings.autoTravel) {
        this.travelTo(next.id, events);
      }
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
    this.enemy = null;
    state.progress.kills = 0;
    state.progress.bossActive = false;
    this.stageDeaths++;
    events.push({ t: 'heroDeath' });

    // Repeated wipes mean the stage is out of reach; step back rather than
    // leaving an idle player stuck in a loop they cannot win.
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
      hero.hp = this.derived.maxHp;   // a level-up is also a full heal
      events.push({ t: 'levelUp', level: hero.level, points });
    }
  }

  // -- loot handling -----------------------------------------------------
  /** Routes a fresh drop through auto-sell, auto-equip and the bag. */
  acquire(item: Item, events: CombatEvent[]): void {
    const state = this.state;
    state.lifetime.itemsFound++;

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
    if ((threshold && RARITY_INDEX[item.rarity] <= RARITY_INDEX[threshold]) || overCap) {
      state.gold += sellValue(item);
      state.lifetime.itemsSold++;
      events.push({ t: 'loot', item, autoSold: true, autoEquipped: false });
      return;
    }

    state.inventory.push(item);
    events.push({ t: 'loot', item, autoSold: false, autoEquipped: false });
  }

  /** Equips `item` if its slot is empty or it beats what is worn. */
  private tryAutoEquip(item: Item): boolean {
    const slots = equipSlotsFor(item);
    if (!slots.length) return false;

    // Prefer an empty slot; otherwise target the weakest occupied one.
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

    this.state.equipment[target] = item;
    if (current) {
      // The displaced item still has to go somewhere. Pushing it blindly is
      // what let the bag grow past its cap during long idle stretches.
      if (this.state.inventory.length < INVENTORY_CAP) {
        this.state.inventory.push(current);
      } else {
        this.state.gold += sellValue(current);
        this.state.lifetime.itemsSold++;
      }
    }
    return true;
  }

  /** Restores the RNG stream position into the save. */
  persistRng(): void {
    this.state.rngState = this.rng.state;
  }

  /** Fast-forwards `ms` of simulation, capped by `maxTicks`. */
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
  if (!base) return [];                       // save references a retired base
  if (base.slot === 'ring') return ['ring1', 'ring2'];
  return [base.slot];
}
