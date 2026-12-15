/**
 * The battle stage.
 *
 * Draws the fight on a pixel-scaled canvas: parallax bands, the hero, the
 * enemy pack, and the transient effects that make an auto-battler feel like
 * something is happening.
 *
 * There is exactly one sprite per character and no animation frames. Movement
 * is entirely procedural - a breathing bob, a lunge on each swing, a squash on
 * impact, a flash when hit, a fade on death. For a game whose whole cast is
 * generated from code, that is the difference between forty sprites and four
 * hundred, and it reads better than a two-frame loop anyway.
 */

import { clamp, fmt, lerp } from '../core/format';
import type { CombatEvent, CombatSnapshot, DamageFlavor } from '../game/combat';
import { MAX_PACK } from '../game/combat';
import { ZONES, zoneArt, zoneById } from '../data/zones';
import { TALENT_BY_ID } from '../data/skills';
import { itemName } from '../game/naming';
import { tKey } from '../i18n';
import { Animator, FRAME_UNITS, frameRect } from './anim';
import { getImage, sprite, zoneBand } from './assets';

/**
 * How large a creature is drawn on the stage, in logical pixels.
 *
 * Not the source frame size: the art is supersampled, and drawing it at its
 * pixel size would make every character twice as big as the stage expects.
 */
const SPRITE = FRAME_UNITS;

/**
 * Source pixels per logical pixel in the backdrop art.
 *
 * The scenery is supersampled like the cast, so a band image is twice the size
 * of the space it occupies. Everything that measures a band - the tile width,
 * the sky's fit - divides by this.
 */
const BAND_SCALE = 2;
/**
 * Target logical width, used to choose an integer pixel scale.
 *
 * Width rather than height, because height is what varies wildly between a
 * phone in portrait and a desktop window. Wide enough to hold the hero and a
 * pack of three without them stacking into one blob.
 */
/**
 * Target logical width, which sets how large the cast draws.
 *
 * Measured against the reference rather than guessed: its characters are also
 * a fraction of the frame. What made this stage feel empty was never their
 * size, it was that there was nothing else in the picture - so the fix went
 * into the scenery, not into zooming in.
 */
const LOGICAL_W = 360;
const MAX_SCALE = 4;
/** Where the characters stand, as a fraction of the logical height. */
const GROUND_FRACTION = 0.82;

/** Colour a drop's loot beam takes, so rarity reads from across the stage. */
const RARITY_GLOW: Record<string, string> = {
  common: '#9aa4b2', uncommon: '#5fd17a', rare: '#4aa3f0',
  epic: '#b06ef2', legendary: '#f0a13a', mythic: '#ff4d6d',
};

/** Colour per spell element, so a firebolt is never mistaken for a frost one. */
const ELEMENT_COLOR: Record<string, string> = {
  fire: '#ff8a3c', cold: '#8fd8ff', lightning: '#c89aff', arcane: '#b06ef2',
};

/** Colour per damage flavour. Reading the fight at a glance is the point. */
const FLAVOR_COLOR: Record<DamageFlavor, string> = {
  hit: '#ffffff',
  crit: '#ffd45c',
  double: '#a8e8ff',
  execute: '#ff4d6d',
  burn: '#ff8a3c',
  frost: '#8fd8ff',
  shock: '#c89aff',
  bleed: '#e0576f',
  thorns: '#9aa4b2',
};

interface FloatingNumber {
  x: number; y: number; text: string; color: string;
  age: number; life: number; scale: number;
}

/**
 * A projectile in flight.
 *
 * An arrow that appears in the enemy the instant the bow is drawn is the same
 * as no arrow at all, so a shot carries its own travel time and the impact it
 * causes is held back until it lands.
 */
interface Shot {
  x0: number; y0: number; x1: number; y1: number;
  age: number; life: number;
  color: string;
  kind: 'arrow' | 'orb';
  /** Height of the ballistic hop, in logical pixels. Zero for a straight line. */
  hop: number;
}

interface Particle {
  x: number; y: number; vx: number; vy: number;
  age: number; life: number; color: string; size: number;
}

/**
 * Shaped effects, as opposed to particles.
 *
 * A swing needs an arc that follows the blade and an impact that expands from
 * where it landed; scattering more dots does not read as either.
 */
interface Effect {
  kind: 'arc' | 'ring' | 'beam' | 'shock';
  x: number; y: number;
  age: number; life: number;
  color: string;
  size: number;
  /** Arc only: direction the sweep travels. */
  dir: number;
}

/** Per-slot animation state for one member of the pack. */
interface SlotFx {
  anim: Animator;
  /** Distance still to walk in from off-screen, in logical pixels. */
  enter: number;
  /** Sprite last drawn here, so a corpse can finish dying after it is gone. */
  spriteId: string | null;
  boss: boolean;
  alive: boolean;
}

export interface StageOptions {
  reducedMotion: boolean;
  /** Drops the incidental effects as well as halving the frame rate. */
  powerSaver: boolean;
  showDamageNumbers: boolean;
  /** Gold, experience and drop names floating off a kill. */
  showRewardText: boolean;
}

/**
 * How a swing reads on screen, decided by what is in the hero's hand.
 *
 * A bow that swings like a sword is the single most confusing thing an
 * auto-battler can draw, and an empty hand is nearly as bad - hence the fist,
 * which at least looks deliberate.
 */
type AttackShape = 'melee' | 'arrow' | 'orb' | 'fist';

function attackShape(art: string | null): AttackShape {
  if (!art) return 'fist';
  if (art === 'bow') return 'arrow';
  if (art === 'staff') return 'orb';
  return 'melee';
}

function newSlot(): SlotFx {
  return { anim: new Animator(), enter: 0, spriteId: null, boss: false, alive: false };
}

export class BattleStage {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private scale = 1;
  /** Device pixels per logical unit, set by `resize`. */
  private device = 1;
  private w = 320;
  private h = 180;

  private numbers: FloatingNumber[] = [];
  private shots: Shot[] = [];
  /** Impacts waiting on a projectile to arrive. */
  private delayed: { left: number; run: () => void }[] = [];
  private particles: Particle[] = [];
  private effects: Effect[] = [];
  private slots: SlotFx[] = Array.from({ length: MAX_PACK }, newSlot);
  private hero = new Animator();

  private shake = 0;
  private scroll = 0;
  /** 0..1 how much the hero is walking, which also drives the parallax. */
  private travel = 0;
  private flashScreen = 0;
  private observer: ResizeObserver | null = null;

  options: StageOptions = {
    reducedMotion: false, powerSaver: false, showDamageNumbers: true, showRewardText: true,
  };

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    const ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx) throw new Error('2d canvas context unavailable');
    this.ctx = ctx;

    // The canvas is measured from its layout box, which is zero until it is in
    // the document - and it is constructed before then. A ResizeObserver
    // covers that first layout as well as window resizes and device rotation.
    if (typeof ResizeObserver !== 'undefined') {
      this.observer = new ResizeObserver(() => this.resize());
      this.observer.observe(canvas);
    }
    this.resize();
  }

  destroy(): void {
    this.observer?.disconnect();
    this.observer = null;
  }

  resize(): void {
    const rect = this.canvas.getBoundingClientRect();
    if (rect.width < 2 || rect.height < 2) return;
    const cssW = rect.width;
    const cssH = rect.height;
    const dpr = Math.min(window.devicePixelRatio || 1, 3);

    this.scale = Math.max(1, Math.min(MAX_SCALE, Math.round(cssW / LOGICAL_W)));
    this.w = Math.max(200, Math.round(cssW / this.scale));
    this.h = Math.max(120, Math.round(cssH / this.scale));

    this.canvas.width = Math.round(cssW * dpr);
    this.canvas.height = Math.round(cssH * dpr);
    // How many device pixels one logical unit is worth. Band caches are built
    // at that resolution, so a cache made for another window is useless.
    const device = this.canvas.width / this.w;
    if (Math.abs(device - this.device) > 0.001) {
      this.device = device;
      this.bands.clear();
    }
    this.ctx.setTransform(1, 0, 0, 1, 0, 0);
    this.ctx.scale((cssW * dpr) / this.w, (cssH * dpr) / this.h);
    this.ctx.imageSmoothingEnabled = false;
  }

  private get groundY(): number {
    return Math.round(this.h * GROUND_FRACTION);
  }

  private get heroX(): number {
    return Math.round(this.w * 0.26);
  }

  /** Where a pack member stands, and how large it draws. */
  private slotPlacement(slot: number): { x: number; y: number; scale: number } {
    const depth = [0, 1, 2][clamp(slot, 0, 2)];
    const xs = [0.58, 0.76, 0.90];
    const scales = [1.0, 0.86, 0.74];
    return {
      x: Math.round(this.w * xs[depth]),
      y: this.groundY - depth * 7,
      scale: scales[depth],
    };
  }

  /** Where the hero's hand is, which is where a shot leaves from. */
  private handPoint(): { x: number; y: number } {
    return { x: this.heroX + 17, y: this.groundY - 46 };
  }

  /** Converts combat events into the animation and effects that represent them. */
  push(events: CombatEvent[], snapshot: CombatSnapshot, weaponArt: string | null = null): void {
    const heroX = this.heroX;
    const groundY = this.groundY;
    const shape = attackShape(weaponArt);

    for (const event of events) {
      switch (event.t) {
        case 'heroHit': {
          const place = this.slotPlacement(event.slot);
          const fx = this.slots[clamp(event.slot, 0, MAX_PACK - 1)];
          const swung = event.flavor === 'hit' || event.flavor === 'crit'
            || event.flavor === 'double' || event.flavor === 'execute';
          const color = FLAVOR_COLOR[event.flavor];
          let delay = 0;

          if (swung) {
            this.hero.play('attack', true);
            delay = this.launch(shape, place.x, place.y - 34, color);
          }

          const land = () => this.landHit(event.damage, event.flavor, event.killed, place, fx);
          if (delay > 0) this.schedule(delay, land);
          else land();
          break;
        }

        case 'enemyHit': {
          const fx = this.slots[clamp(event.slot, 0, MAX_PACK - 1)];
          if (fx.alive) fx.anim.play('attack', true);
          if (event.dodged) {
            this.number(heroX, groundY - 58, '—', '#7fd4f0', 0.9);
          } else {
            this.hero.play('hurt', true);
            this.shake = Math.max(this.shake, 0.6);
            this.number(heroX, groundY - 58, `-${event.damage.toLocaleString()}`,
              event.blocked ? '#8fd4ff' : '#ff6b7f', 1);
            this.ring(heroX, groundY - 34, event.blocked ? '#8fd4ff' : '#ff6b7f', 14);
            this.burst(heroX, groundY - 32, '#ff6b7f', 5);
          }
          break;
        }

        case 'skill':
          this.castFx(event, snapshot);
          break;

        case 'lifesteal':
          this.number(heroX + 18, groundY - 78, `+${event.amount}`, '#b2334a', 0.85);
          break;

        case 'levelUp':
          this.ring(heroX, groundY - 42, '#ffd45c', 60);
          this.burst(heroX, groundY - 42, '#ffd45c', 34);
          this.number(heroX, groundY - 92, `LV ${event.level}`, '#ffd45c', 1.8);
          this.flashScreen = 0.4;
          break;

        case 'kill': {
          // What the kill was worth, over the body that paid it. Small, brief,
          // and two lines apart so a fast fight does not stack them into mush.
          const place = this.slotPlacement(event.slot);
          if (event.drop.gold > 0) {
            this.reward(place.x - 12, place.y - 46, `+${fmt(event.drop.gold, 0)}`, '#e8b64c', 1);
          }
          if (event.drop.xp > 0) {
            this.reward(place.x + 16, place.y - 38, `+${fmt(event.drop.xp, 0)} XP`, '#7fa8f0', 0.85);
          }
          break;
        }

        case 'loot':
          if (!event.autoSold) {
            const color = RARITY_GLOW[event.item.rarity] ?? '#ffffff';
            const drop = this.slotPlacement(0);
            this.beam(drop.x, groundY, color);
            // Over the beam that marks the drop: the item, and under it the
            // grade, which is the part worth reading from across the room. The
            // second line is pinned to the first rather than placed on its own,
            // or the stacking rule can lift it above the name it belongs to.
            const row = this.reward(drop.x, drop.y - 78, itemName(event.item), color, 1);
            this.reward(drop.x, row + 10, tKey(`rarity.${event.item.rarity}`), color, 0.85, false);
          }
          break;

        case 'spawn':
          for (let i = 0; i < MAX_PACK; i++) {
            const fx = this.slots[i];
            const id = event.enemyIds[i];
            if (id) {
              // Fresh arrivals walk in from off-stage rather than popping in.
              fx.spriteId = id;
              fx.boss = event.boss;
              fx.alive = true;
              fx.enter = 46;
              fx.anim.reset('walk');
            } else if (!fx.alive) {
              fx.spriteId = null;
            }
          }
          break;

        case 'heroDeath':
          this.hero.play('die', true);
          this.flashScreen = 0.45;
          break;

        case 'revive':
          this.hero.reset('idle');
          break;

        default:
          break;
      }
    }

    for (const enemy of snapshot.enemies) {
      const fx = this.slots[clamp(enemy.slot, 0, MAX_PACK - 1)];
      fx.spriteId = enemy.def.id;
      fx.boss = enemy.boss;
      fx.alive = true;
    }
    // With nothing left to fight the hero walks on to the next encounter,
    // which is what the parallax is scrolling for.
    this.travel = snapshot.enemies.length === 0 && !snapshot.dead ? 1 : 0;
  }

  /**
   * The visible half of one landed hit.
   *
   * Split out of `push` because a shot has to be able to run it later: the
   * number, the ring and the death all belong to the moment of contact, not
   * the moment the string was released.
   */
  private landHit(damage: number, flavor: DamageFlavor, killed: boolean,
                  place: { x: number; y: number }, fx: SlotFx): void {
    const color = FLAVOR_COLOR[flavor];
    if (damage > 0) {
      if (fx.alive) fx.anim.play('hurt', true);
      const big = flavor === 'crit' || flavor === 'execute';
      this.number(place.x, place.y - 58, damage.toLocaleString(), color, big ? 1.6 : 1);
      this.ring(place.x, place.y - 34, color, big ? 26 : 15);
      this.burst(place.x, place.y - 34, color, big ? 16 : 6);
      if (big) {
        this.shake = 1;
        this.flashScreen = flavor === 'execute' ? 0.5 : 0.28;
      }
    } else {
      this.number(place.x, place.y - 58, '·', '#9aa4b2', 0.9);
    }
    if (killed) {
      fx.alive = false;
      fx.anim.play('die', true);
      this.burst(place.x, place.y - 32, color, 20);
      this.ring(place.x, place.y - 30, '#ffffff', 34);
    }
  }

  /**
   * Fires whatever the hero is holding at a target, and reports the flight
   * time so the caller can hold the impact back until it arrives.
   */
  private launch(shape: AttackShape, tx: number, ty: number, color: string): number {
    const hand = this.handPoint();
    if (shape === 'melee') {
      this.arc(this.heroX + 34, this.groundY - 44, color, 1);
      return 0;
    }
    if (shape === 'fist') {
      // No weapon: a short jab and a knuckle flash, so at least it reads as a
      // punch rather than a wave.
      this.arc(this.heroX + 26, this.groundY - 46, color, 1);
      this.ring(this.heroX + 30, this.groundY - 46, color, 9);
      return 0;
    }
    return this.shoot(shape === 'arrow' ? 'arrow' : 'orb', hand.x, hand.y, tx, ty, color);
  }

  /** The visuals for one cast, by what the ability actually does. */
  private castFx(event: { id: string; damage: number; heal: number },
                 snapshot: CombatSnapshot): void {
    const heroX = this.heroX;
    const groundY = this.groundY;
    const def = TALENT_BY_ID[event.id];
    const effect = def?.effect;

    // The ability's own name, over the hero, every time one fires. Without it
    // an auto-battler is a light show: things happen and the player never
    // learns which button caused which.
    if (def) {
      this.reward(heroX, groundY - 104, tKey(def.label).toUpperCase(), '#ffe9a8', 1.15);
    }

    if (event.heal > 0) {
      this.number(heroX, groundY - 72, `+${event.heal.toLocaleString()}`, '#5fd17a', 1.2);
      this.ring(heroX, groundY - 40, '#5fd17a', 30);
      this.burst(heroX, groundY - 36, '#5fd17a', 12);
      return;
    }
    if (!effect) return;

    if (effect.type === 'buff') {
      this.ring(heroX, groundY - 40, '#ffd45c', 44);
      this.burst(heroX, groundY - 40, '#ffd45c', 18);
      return;
    }
    if (event.damage <= 0) return;

    const color = effect.type === 'bolt' || effect.type === 'nova'
      ? ELEMENT_COLOR[effect.element]
      : '#ffd45c';

    if (effect.type === 'strike' || effect.type === 'cleave') {
      this.hero.play('attack', true);
      this.arc(heroX + 34, groundY - 44, color, 1);
      if (effect.type === 'cleave') {
        for (const enemy of snapshot.enemies) {
          const place = this.slotPlacement(enemy.slot);
          this.arc(place.x, place.y - 40, color, -1);
        }
      }
      return;
    }

    // A spell: the hero casts, and something visibly travels.
    this.hero.play('attack', true);
    const hand = this.handPoint();
    this.ring(hand.x, hand.y, color, 16);

    if (effect.type === 'nova') {
      // A nova leaves the caster in every direction at once.
      this.shockwave(heroX, groundY - 34, color);
      for (const enemy of snapshot.enemies) {
        const place = this.slotPlacement(enemy.slot);
        const delay = this.shoot('orb', hand.x, hand.y, place.x, place.y - 34, color);
        this.schedule(delay, () => {
          this.shockwave(place.x, place.y - 34, color);
          this.burst(place.x, place.y - 34, color, 10);
        });
      }
      return;
    }

    const front = snapshot.enemies[0];
    const place = this.slotPlacement(front ? front.slot : 0);
    const delay = this.shoot('orb', hand.x, hand.y, place.x, place.y - 34, color);
    this.schedule(delay, () => {
      this.ring(place.x, place.y - 34, color, 30);
      this.burst(place.x, place.y - 34, color, 16);
    });
  }

  /**
   * Sends a projectile and returns its flight time in seconds.
   *
   * Under reduced motion nothing is drawn and the flight time is zero, so the
   * hit lands the instant it is dealt - the setting exists to stop things
   * moving across the screen, not to add latency to the numbers.
   */
  private shoot(kind: Shot['kind'], x0: number, y0: number, x1: number, y1: number,
                color: string): number {
    if (this.options.reducedMotion) return 0;
    const dist = Math.hypot(x1 - x0, y1 - y0);
    const life = clamp(dist / 620, 0.07, 0.26);
    if (this.shots.length > 40) this.shots.shift();
    this.shots.push({
      x0, y0, x1, y1, age: 0, life, color, kind,
      hop: kind === 'arrow' ? 10 : 4,
    });
    return life;
  }

  /**
   * Runs `fn` after `delay` seconds of stage time.
   *
   * The queue is capped and overflow fires immediately rather than being
   * dropped: at a thousand times speed the events arrive faster than any
   * projectile could cross the stage, and a lost impact would mean an enemy
   * that never visibly dies.
   */
  private schedule(delay: number, run: () => void): void {
    if (this.delayed.length > 64) this.delayed.shift()?.run();
    this.delayed.push({ left: delay, run });
  }

  private number(x: number, y: number, text: string, color: string, scale: number): void {
    if (!this.options.showDamageNumbers) return;
    this.label(x + (Math.random() * 10 - 5), y, text, color, scale);
  }

  /**
   * What a kill paid out, or what dropped from it.
   *
   * Behind its own setting and never jittered: damage numbers are a texture
   * and can scatter, but a player reading how much gold a wolf was worth is
   * reading, and a column that jumps sideways is unreadable.
   */
  private reward(x: number, y: number, text: string, color: string, scale: number,
                 lift = true): number {
    if (!this.options.showRewardText) return y;
    return this.label(x, y, text, color, scale, lift);
  }

  /** Places one floating label and reports the row it ended up on. */
  private label(x: number, y: number, text: string, color: string, scale: number,
                lift = true): number {
    // Cap the pool: a fast character can otherwise queue hundreds of labels a
    // second and spend the whole frame budget on text.
    if (this.numbers.length > 44) this.numbers.shift();
    // Never above the top of the stage: a label lifted clear of a stack is
    // still no use if it has been lifted off the screen.
    const row = Math.max(10, lift ? this.freeRow(x, y) : y);
    this.numbers.push({ x, y: row, text, color, age: 0, life: 0.9 + scale * 0.2, scale });
    return row;
  }

  /**
   * Lifts a label clear of the ones already there.
   *
   * A fast character, three pack members and elemental riders put four or five
   * numbers on the same pixel inside a tenth of a second, and stacked text is
   * not a number - it is a smudge. Labels drift upward as they age, so
   * stepping the newest one up puts it in the gap the previous one just left.
   */
  private freeRow(x: number, y: number): number {
    let row = y;
    for (let step = 0; step < 7; step++) {
      const clash = this.numbers.some((n) =>
        n.age < 0.4 && Math.abs(n.x - x) < 30 && Math.abs(n.y - row) < 9);
      if (!clash) break;
      row -= 10;
    }
    return row;
  }

  private effect(kind: Effect['kind'], x: number, y: number, color: string,
                 size: number, life: number, dir = 1): void {
    if (this.options.reducedMotion) return;
    if (this.effects.length > 40) this.effects.shift();
    this.effects.push({ kind, x, y, color, size, life, age: 0, dir });
  }

  /** A blade sweep, drawn as a thinning crescent that follows the swing. */
  private arc(x: number, y: number, color: string, dir: number): void {
    this.effect('arc', x, y, color, 30, 0.22, dir);
  }

  /** An expanding impact ring at the point of contact. */
  private ring(x: number, y: number, color: string, size: number): void {
    this.effect('ring', x, y, color, size, 0.3);
  }

  /** A rising column marking a drop worth looking at. */
  private beam(x: number, y: number, color: string): void {
    this.effect('beam', x, y, color, 40, 0.75);
  }

  /** A flat spreading disc, for spells that hit the whole pack. */
  private shockwave(x: number, y: number, color: string): void {
    this.effect('shock', x, y, color, 34, 0.35);
  }

  private burst(x: number, y: number, color: string, count: number): void {
    if (this.options.reducedMotion) return;
    // Sparks are decoration. On power saver they are the first thing to go:
    // they are the largest per-frame cost that nothing in the game reads.
    if (this.options.powerSaver) return;
    if (this.particles.length > 180) return;
    for (let i = 0; i < count; i++) {
      const angle = Math.random() * Math.PI * 2;
      const speed = 22 + Math.random() * 60;
      this.particles.push({
        x, y,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed - 28,
        age: 0, life: 0.35 + Math.random() * 0.45,
        color, size: 1 + Math.round(Math.random() * 1.8),
      });
    }
  }

  /**
   * How many supply caches are standing in the scene, set by the screen.
   *
   * The stage does not read game state - it is handed what to draw - so this
   * is a plain number and the hit box below is how a tap gets back.
   */
  chests = 0;

  /**
   * Pre-rendered layers.
   *
   * The sky, the edge framing and the vignette do not change from frame to
   * frame - only the scroll offset does - yet each was being rebuilt every
   * frame: the sky rescaled to the stage width with smoothing on, the frame
   * image drawn twice at a computed size, and a fresh radial gradient
   * allocated. On a phone that is the whole frame budget. Measured at four
   * times CPU throttling the stage ran at fifteen frames a second, and a main
   * thread blocked for two hundred milliseconds at a time drops the taps that
   * land during it - which is what "I have to press it a hundred times" is.
   *
   * Each is painted once and reused until the stage is resized or the zone
   * changes.
   */
  private layerKey = '';
  /** Parallax bands pre-scaled to the space they cover, keyed by asset path. */
  private bands = new Map<string, { canvas: HTMLCanvasElement; tile: number; tall: number }>();
  private skyLayer: HTMLCanvasElement | null = null;
  /** Edge framing and vignette, together: one blit rather than two. */
  private overlayLayer: HTMLCanvasElement | null = null;

  /** Canvas pixels per logical unit, so a DOM click can be put in stage space. */
  get pixelScale(): number { return this.scale; }
  private chestBox: { x: number; y: number; r: number } | null = null;
  private chestClock = 0;

  /** True when a click at these canvas coordinates landed on a cache. */
  hitChest(x: number, y: number): boolean {
    const box = this.chestBox;
    if (!box) return false;
    const dx = x - box.x;
    const dy = y - box.y;
    return dx * dx + dy * dy <= box.r * box.r;
  }

  // -- drawing -----------------------------------------------------------
  render(dt: number, zoneId: string, heroTier: string, weaponArt: string | null): void {
    const ctx = this.ctx;
    const motion = this.options.reducedMotion ? 0 : 1;
    const decay = (v: number, rate: number) => Math.max(0, v - dt * rate);

    this.shake = decay(this.shake, 5);
    this.flashScreen = decay(this.flashScreen, 3.2);
    this.runDelayed(dt);

    // The world only slides past while the hero is actually walking, so the
    // parallax means something instead of being ambient wallpaper.
    this.hero.setBase(this.travel > 0 ? 'walk' : 'idle');
    this.hero.update(dt * motion || dt);
    this.scroll = (this.scroll + dt * (this.travel > 0 ? 46 : 7) * motion) % 100000;

    for (const fx of this.slots) {
      if (fx.enter > 0) {
        fx.enter = Math.max(0, fx.enter - dt * 58);
        fx.anim.setBase(fx.enter > 0 ? 'walk' : 'idle');
      }
      fx.anim.update(dt * motion || dt);
      if (fx.anim.dead) fx.spriteId = null;
    }

    ctx.save();
    if (this.shake > 0 && motion) {
      ctx.translate(
        Math.round((Math.random() - 0.5) * this.shake * 4),
        Math.round((Math.random() - 0.5) * this.shake * 3),
      );
    }

    this.drawBackground(zoneId);
    this.drawForeground(zoneId);
    this.drawEffects(dt, 'under');
    for (let i = MAX_PACK - 1; i >= 0; i--) this.drawEnemy(i, motion);
    this.drawHero(heroTier, weaponArt);
    this.drawChests(dt);
    this.drawEffects(dt, 'over');
    this.drawShots(dt);
    this.drawParticles(dt);
    this.drawNumbers(dt);

    ctx.restore();

    if (this.flashScreen > 0.01) {
      ctx.save();
      ctx.globalAlpha = this.flashScreen * 0.5;
      ctx.globalCompositeOperation = 'lighter';
      ctx.fillStyle = '#ffe9c0';
      ctx.fillRect(0, 0, this.w, this.h);
      ctx.restore();
    }
  }

  /**
   * Shaped effects, split into a pass behind the characters and one in front.
   * A ground shockwave under the feet and a blade arc across the chest are the
   * same primitive drawn on either side of the cast.
   */
  private drawEffects(dt: number, layer: 'under' | 'over'): void {
    const ctx = this.ctx;
    for (const e of this.effects) e.age += dt;
    this.effects = this.effects.filter((e) => e.age < e.life);

    for (const e of this.effects) {
      const under = e.kind === 'shock' || e.kind === 'beam';
      if ((layer === 'under') !== under) continue;

      const t = clamp(e.age / e.life, 0, 1);
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      ctx.globalAlpha = (1 - t) * 0.9;
      ctx.strokeStyle = e.color;
      ctx.fillStyle = e.color;

      if (e.kind === 'ring') {
        ctx.lineWidth = Math.max(1, 3 * (1 - t));
        ctx.beginPath();
        ctx.arc(e.x, e.y, e.size * (0.2 + t * 0.9), 0, Math.PI * 2);
        ctx.stroke();
      } else if (e.kind === 'shock') {
        ctx.lineWidth = Math.max(1, 3 * (1 - t));
        ctx.beginPath();
        ctx.ellipse(e.x, e.y + 24, e.size * (0.25 + t), e.size * (0.1 + t * 0.34),
                    0, 0, Math.PI * 2);
        ctx.stroke();
      } else if (e.kind === 'arc') {
        // A crescent swept through the strike, thinning as it passes.
        const spread = Math.PI * 0.85;
        const start = -Math.PI * 0.75 + t * spread;
        ctx.lineWidth = Math.max(1, 5 * (1 - t));
        ctx.beginPath();
        ctx.arc(e.x, e.y, e.size, start, start + spread * 0.55, e.dir < 0);
        ctx.stroke();
      } else if (e.kind === 'beam') {
        const h = e.size * (0.3 + t);
        const grad = ctx.createLinearGradient(e.x, e.y, e.x, e.y - h);
        grad.addColorStop(0, e.color);
        grad.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.fillStyle = grad;
        ctx.fillRect(e.x - 3, e.y - h, 6, h);
      }
      ctx.restore();
    }
    ctx.globalAlpha = 1;
  }

  /** Repaints the cached layers when the stage or the zone changes. */
  private buildLayers(art: string): void {
    const key = `${art}|${this.w}x${this.h}@${this.device}|${this.groundY}`;
    if (key === this.layerKey) return;
    const g = this.groundY;
    // Baked at device resolution and blitted back at logical size, for the
    // same reason the parallax bands are: a layer cached at `this.w` is
    // stretched two or three times by the canvas transform, and the sun, the
    // clouds and the edge framing arrived as blocks. Everything below still
    // draws in logical units - the context carries the scale.
    const d = this.device;
    const dev = (c: HTMLCanvasElement): CanvasRenderingContext2D | null => {
      c.width = Math.max(1, Math.round(this.w * d));
      c.height = Math.max(1, Math.round(this.h * d));
      const cx = c.getContext('2d');
      if (cx) cx.scale(d, d);
      return cx;
    };

    // -- sky ---------------------------------------------------------------
    const sky = getImage(zoneBand(art, 'sky'));
    const frameImg = getImage(zoneBand(art, 'frame'));
    // Only seal the cache once the art it is baking is actually loaded. The
    // first frame runs before the assets arrive, and caching that produced a
    // stage with no sky at all - a flat navy void above the treeline that
    // never repaired itself, because the key matched from then on.
    this.layerKey = sky && frameImg ? key : '';
    const skyCanvas = document.createElement('canvas');
    const sc = dev(skyCanvas);
    if (sc) {
      if (sky) {
        // Fit to width and sit the bottom edge on the horizon. Stretching to
        // the full stage squashes the sun into an ellipse on a portrait phone;
        // cover-fitting crops it out entirely.
        sc.imageSmoothingEnabled = true;
        const dh = Math.ceil(sky.height * (this.w / sky.width));
        const top = g + 6 - dh;
        sc.drawImage(sky, 0, top, this.w, dh);
        if (top > 0) sc.drawImage(sky, 0, 0, sky.width, 1, 0, 0, this.w, top + 1);
      } else {
        sc.fillStyle = '#141122';
        sc.fillRect(0, 0, this.w, this.h);
      }
    }
    this.skyLayer = skyCanvas;

    // -- edge framing and vignette ----------------------------------------
    const frameCanvas = document.createElement('canvas');
    const fc = dev(frameCanvas);
    const img = frameImg;
    if (fc && img) {
      // Full stage height and a capped width, rather than the source's own
      // aspect. Height, because anything short leaves a hard horizontal cut
      // across the sky where the band ends; capped width, because the frame
      // is a border and a border that grows with the window eventually closes
      // over the fight.
      const half = Math.min(this.w * 0.2, 110);
      fc.imageSmoothingEnabled = true;
      fc.globalAlpha = 0.94;
      fc.drawImage(img, 0, 0, img.width / 2, img.height, 0, 0, half, this.h);
      fc.drawImage(img, img.width / 2, 0, img.width / 2, img.height,
        this.w - half, 0, half, this.h);
    }

    // The vignette is painted into the same canvas as the framing: they are
    // both static overlays drawn back to back, and one full-screen blit is
    // half the cost of two.
    const vc = fc;
    if (vc) {
      vc.globalAlpha = 1;
      const vg = vc.createRadialGradient(
        this.w / 2, this.h * 0.52, Math.min(this.w, this.h) * 0.28,
        this.w / 2, this.h * 0.52, Math.max(this.w, this.h) * 0.72);
      vg.addColorStop(0, 'rgba(12,14,24,0)');
      vg.addColorStop(1, 'rgba(12,14,24,0.26)');
      vc.fillStyle = vg;
      vc.fillRect(0, 0, this.w, this.h);
    }
    this.overlayLayer = fc ? frameCanvas : null;
  }

  private drawBackground(zoneId: string): void {
    const ctx = this.ctx;
    const zone = zoneById(zoneId) ?? ZONES[0];
    // Generated chapters borrow an authored zone's backdrop; the art id is not
    // the zone id past the Throne.
    const art = zoneArt(zone.id);
    this.buildLayers(art);
    const g = this.groundY;

    if (this.skyLayer) ctx.drawImage(this.skyLayer, 0, 0);

    // Offsets chosen so each band's own ground line lands on the stage's:
    // the near band is tall now, and its horizon sits 26 units up from its
    // bottom edge.
    // The far band is drawn high: its landmark has to clear the near band's
    // treeline or the zone has no horizon.
    this.drawBand(zoneBand(art, 'far'), this.scroll * 0.12, g - 132);
    this.drawBand(zoneBand(art, 'mid'), this.scroll * 0.34, g - 124);
    this.drawBand(zoneBand(art, 'ground'), this.scroll * 1.0, g - 8, true);
  }

  /**
   * The supply caches waiting on the ground.
   *
   * Drawn low and to the hero's left, where nothing else in the scene stands,
   * and bobbing so the eye catches it: a reward that waits is only a reward
   * if it is noticed. The glow is what says "this is for you" without a word
   * of text on the screen.
   */
  private drawChests(dt: number): void {
    this.chestBox = null;
    if (this.chests <= 0) return;
    const ctx = this.ctx;
    const img = getImage('icons/lootbox.png');
    this.chestClock += dt;

    // Big enough to be a target on a phone, and lifted clear of the hero's
    // name plate along the bottom of the stage.
    const size = 34;
    const x = Math.round(this.w * 0.12);
    const bob = this.options.reducedMotion ? 0 : Math.sin(this.chestClock * 2.6) * 3;
    const y = Math.round(this.groundY - 30 + bob);
    this.chestBox = { x, y, r: size };

    const pulse = this.options.reducedMotion ? 0.6 : 0.6 + Math.sin(this.chestClock * 3.4) * 0.28;
    ctx.save();
    // A pool of light under it, so it reads as sitting on the ground rather
    // than pasted over it.
    ctx.globalAlpha = 0.34 * pulse;
    ctx.fillStyle = '#ffd45c';
    ctx.beginPath();
    ctx.ellipse(x, this.groundY - 6, size * 0.8, size * 0.3, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.globalAlpha = 1;

    if (img) {
      // Scaled down from its source, so it wants the same smoothing the
      // characters get.
      ctx.imageSmoothingEnabled = true;
      ctx.drawImage(img, x - size / 2, y - size / 2, size, size);
    } else {
      ctx.fillStyle = '#c98a08';
      ctx.fillRect(x - size / 2, y - size / 2, size, size);
    }

    // Stacked caches show as a count rather than as three boxes in a row -
    // three is the cap, and three boxes read as scenery. Drawn here rather
    // than queued as a floating label: this one is static, and the floating
    // ones are switched off by the damage-numbers setting.
    if (this.chests > 1) {
      ctx.font = '700 13px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.lineWidth = 3;
      ctx.strokeStyle = '#262b3a';
      ctx.strokeText(`x${this.chests}`, x + size * 0.5, y - size * 0.42);
      ctx.fillStyle = '#ffe9a8';
      ctx.fillText(`x${this.chests}`, x + size * 0.5, y - size * 0.42);
    }
    ctx.restore();
  }

  /**
   * Foliage at the edges of the stage and a darkened rim, drawn over the
   * scenery and under the cast.
   *
   * This does not scroll. It is pinned to the screen, not to the world: it is
   * the window the fight is seen through, and a window that slides past is a
   * hedge. The vignette is the same idea in light rather than in shape.
   */
  private drawForeground(zoneId: string): void {
    const ctx = this.ctx;
    this.buildLayers(zoneArt(zoneById(zoneId)?.id ?? ZONES[0].id));
    if (this.overlayLayer) ctx.drawImage(this.overlayLayer, 0, 0, this.w, this.h);
  }

  /**
   * One parallax band, baked once at the resolution it will actually be shown
   * at.
   *
   * Scaling the source with smoothing, two or three tiles wide, three bands
   * deep, sixty times a second was most of what the stage cost on a phone, so
   * each band is scaled once into a cache and then blitted. What the cache
   * must not do is bake at *logical* size: the canvas carries a logical ->
   * device transform of two or three on any phone, so a band cached at 320
   * was blown up to 1170 device pixels by nearest neighbour on every frame.
   * The art is supersampled and anti-aliased precisely so that it does not
   * have to look like that - the pipeline spends four times the pixels on an
   * edge and the stage was throwing the result away at the last step.
   */
  private bandTile(path: string): { canvas: HTMLCanvasElement; tile: number; tall: number } | null {
    const cached = this.bands.get(path);
    if (cached) return cached;
    const img = getImage(path);
    if (!img) return null;
    const tile = Math.max(1, Math.round(img.width / BAND_SCALE));
    const tall = Math.max(1, Math.round(img.height / BAND_SCALE));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(tile * this.device));
    canvas.height = Math.max(1, Math.round(tall * this.device));
    const c = canvas.getContext('2d');
    if (!c) return null;
    c.imageSmoothingEnabled = true;
    c.drawImage(img, 0, 0, canvas.width, canvas.height);
    const entry = { canvas, tile, tall };
    this.bands.set(path, entry);
    return entry;
  }

  private drawBand(path: string, offset: number, y: number, extendDown = false): void {
    const band = this.bandTile(path);
    if (!band) return;
    const ctx = this.ctx;
    const { canvas, tile, tall } = band;
    // Integer offsets: a fractional destination re-enables resampling on every
    // blit, which is the cost this cache exists to avoid.
    const start = -Math.round(offset % tile);

    ctx.save();
    // The cache holds exactly as many pixels as the destination covers, so
    // this is a one-to-one blit however the transform is set; smoothing is on
    // only to absorb the half pixel when the device ratio is not whole, which
    // is the difference between a seam between tiles and none.
    ctx.imageSmoothingEnabled = true;
    for (let x = start; x < this.w; x += tile) {
      ctx.drawImage(canvas, x, y, tile, tall);
    }
    if (extendDown) {
      const bottom = y + tall;
      const remaining = this.h - bottom;
      if (remaining > 0) {
        const srcY = canvas.height - 1;
        for (let x = start; x < this.w; x += tile) {
          // The band's last row, stretched to the bottom of the stage.
          ctx.drawImage(canvas, 0, srcY, canvas.width, 1, x, bottom, tile, remaining);
        }
      }
    }
    ctx.restore();
  }

  private drawHero(tier: string, weaponArt: string | null): void {
    const ctx = this.ctx;
    const body = getImage(sprite(`hero_${tier}`));
    if (!body) return;

    const [sx, sy, sw, sh] = frameRect(this.hero.frame);
    const x = Math.round(this.heroX - SPRITE / 2);
    const y = Math.round(this.groundY - SPRITE);

    // Smoothing on for characters only: their source is larger than the box
    // they land in, and nearest-neighbour would throw away exactly the detail
    // the supersample was rendered for. The backdrops stay hard-edged.
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(body, sx, sy, sw, sh, x, y, SPRITE, SPRITE);
    if (weaponArt) {
      const weapon = getImage(sprite(`weapon_${weaponArt}`));
      // The weapon strip is posed from the same joints, so the same frame
      // index puts the blade in the hand without any runtime maths.
      if (weapon) ctx.drawImage(weapon, sx, sy, sw, sh, x, y, SPRITE, SPRITE);
    }
    ctx.imageSmoothingEnabled = false;
  }

  private drawEnemy(slot: number, motion: number): void {
    const fx = this.slots[slot];
    if (!fx.spriteId) return;
    const img = getImage(sprite(fx.spriteId));
    if (!img) return;

    const ctx = this.ctx;
    const place = this.slotPlacement(slot);
    const size = place.scale * (fx.boss ? 1.3 : 1);
    const w = SPRITE * size;
    const h = SPRITE * size;
    const x = place.x - w / 2 + fx.enter;
    const y = place.y - h;

    const [sx, sy, sw, sh] = frameRect(fx.anim.frame);

    ctx.save();
    ctx.imageSmoothingEnabled = true;
    // Back ranks sit slightly into the haze so the focused enemy reads first.
    ctx.globalAlpha = slot === 0 ? 1 : 0.92;
    // Enemies are authored facing right, same as the hero; mirror so the two
    // face each other.
    ctx.translate(x + w, y);
    ctx.scale(-1, 1);
    ctx.drawImage(img, sx, sy, sw, sh, 0, 0, w, h);
    ctx.restore();

    if (motion && fx.anim.clip === 'hurt') {
      ctx.save();
      ctx.imageSmoothingEnabled = true;
      ctx.globalAlpha = (1 - fx.anim.progress) * 0.7;
      ctx.globalCompositeOperation = 'lighter';
      ctx.translate(x + w, y);
      ctx.scale(-1, 1);
      ctx.drawImage(img, sx, sy, sw, sh, 0, 0, w, h);
      ctx.restore();
    }
  }

  /** Fires everything whose flight time has run out. */
  private runDelayed(dt: number): void {
    if (!this.delayed.length) return;
    const due: (() => void)[] = [];
    const still: { left: number; run: () => void }[] = [];
    for (const item of this.delayed) {
      item.left -= dt;
      if (item.left <= 0) due.push(item.run);
      else still.push(item);
    }
    this.delayed = still;
    for (const run of due) run();
  }

  /**
   * Arrows and spell orbs in flight.
   *
   * An arrow is drawn along its own heading so it points where it is going;
   * an orb is a bright core with a short tail behind it. Both hop slightly,
   * which is what stops a straight line from reading as a laser.
   */
  private drawShots(dt: number): void {
    const ctx = this.ctx;
    for (const shot of this.shots) shot.age += dt;
    this.shots = this.shots.filter((shot) => shot.age < shot.life);

    for (const shot of this.shots) {
      const t = clamp(shot.age / shot.life, 0, 1);
      const x = lerp(shot.x0, shot.x1, t);
      const y = lerp(shot.y0, shot.y1, t) - Math.sin(Math.PI * t) * shot.hop;
      // A step back along the path gives the heading and the tail at once.
      const back = Math.max(0, t - 0.14);
      const px = lerp(shot.x0, shot.x1, back);
      const py = lerp(shot.y0, shot.y1, back) - Math.sin(Math.PI * back) * shot.hop;

      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      ctx.strokeStyle = shot.color;
      ctx.fillStyle = shot.color;

      if (shot.kind === 'arrow') {
        ctx.globalAlpha = 0.9;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(px, py);
        ctx.lineTo(x, y);
        ctx.stroke();
        ctx.fillStyle = '#ffe9c0';
        ctx.fillRect(Math.round(x) - 1, Math.round(y) - 1, 2, 2);
      } else {
        ctx.globalAlpha = 0.35;
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.moveTo(px, py);
        ctx.lineTo(x, y);
        ctx.stroke();
        ctx.globalAlpha = 0.95;
        ctx.beginPath();
        ctx.arc(x, y, 3, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(Math.round(x) - 1, Math.round(y) - 1, 2, 2);
      }
      ctx.restore();
    }
    ctx.globalAlpha = 1;
  }

  private drawParticles(dt: number): void {
    const ctx = this.ctx;
    for (const p of this.particles) {
      p.age += dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vy += 200 * dt;
    }
    this.particles = this.particles.filter((p) => p.age < p.life);

    for (const p of this.particles) {
      ctx.globalAlpha = clamp(1 - p.age / p.life, 0, 1);
      ctx.fillStyle = p.color;
      ctx.fillRect(Math.round(p.x), Math.round(p.y), p.size, p.size);
    }
    ctx.globalAlpha = 1;
  }

  private drawNumbers(dt: number): void {
    const ctx = this.ctx;
    for (const n of this.numbers) {
      n.age += dt;
      n.y -= dt * 28;
    }
    this.numbers = this.numbers.filter((n) => n.age < n.life);

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round';
    for (const n of this.numbers) {
      const t = n.age / n.life;
      const size = Math.round(lerp(9, 6, t) * n.scale);
      ctx.font = `bold ${size}px "Courier New", monospace`;
      ctx.globalAlpha = clamp(1 - t * t, 0, 1);
      // An ink outline rather than an offset drop shadow: the stage runs from
      // a night sky to bright snow, and a shadow that reads on one is
      // invisible on the other. The outline is the same pen the sprites and
      // the panels are drawn with.
      ctx.strokeStyle = '#262b3a';
      ctx.lineWidth = Math.max(2, size * 0.34);
      ctx.strokeText(n.text, Math.round(n.x), Math.round(n.y));
      ctx.fillStyle = n.color;
      ctx.fillText(n.text, Math.round(n.x), Math.round(n.y));
    }
    ctx.globalAlpha = 1;
  }
}
