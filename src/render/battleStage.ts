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

import { clamp, lerp } from '../core/format';
import type { CombatEvent, CombatSnapshot, DamageFlavor } from '../game/combat';
import { MAX_PACK } from '../game/combat';
import { ZONE_BY_ID, ZONES } from '../data/zones';
import { Animator, FRAME_SIZE, frameRect } from './anim';
import { getImage, sprite, zoneBand } from './assets';

const SPRITE = FRAME_SIZE;
/**
 * Target logical width, used to choose an integer pixel scale.
 *
 * Width rather than height, because height is what varies wildly between a
 * phone in portrait and a desktop window. Wide enough to hold the hero and a
 * pack of three without them stacking into one blob.
 */
const LOGICAL_W = 360;
const MAX_SCALE = 4;
/** Where the characters stand, as a fraction of the logical height. */
const GROUND_FRACTION = 0.80;

/** Colour a drop's loot beam takes, so rarity reads from across the stage. */
const RARITY_GLOW: Record<string, string> = {
  common: '#9aa4b2', uncommon: '#5fd17a', rare: '#4aa3f0',
  epic: '#b06ef2', legendary: '#f0a13a', mythic: '#ff4d6d',
};

/** Colour per damage flavour. Reading the fight at a glance is the point. */
const FLAVOR_COLOR: Record<DamageFlavor, string> = {
  hit: '#ffffff',
  crit: '#ffd45c',
  double: '#a8e8ff',
  execute: '#ff4d6d',
  burn: '#ff8a3c',
  shock: '#c89aff',
  bleed: '#e0576f',
  thorns: '#9aa4b2',
};

interface FloatingNumber {
  x: number; y: number; text: string; color: string;
  age: number; life: number; scale: number;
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
  showDamageNumbers: boolean;
}

function newSlot(): SlotFx {
  return { anim: new Animator(), enter: 0, spriteId: null, boss: false, alive: false };
}

export class BattleStage {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private scale = 1;
  private w = 320;
  private h = 180;

  private numbers: FloatingNumber[] = [];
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

  options: StageOptions = { reducedMotion: false, showDamageNumbers: true };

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

  /** Converts combat events into the animation and effects that represent them. */
  push(events: CombatEvent[], snapshot: CombatSnapshot): void {
    const heroX = this.heroX;
    const groundY = this.groundY;

    for (const event of events) {
      switch (event.t) {
        case 'heroHit': {
          const place = this.slotPlacement(event.slot);
          const fx = this.slots[clamp(event.slot, 0, MAX_PACK - 1)];
          const swung = event.flavor === 'hit' || event.flavor === 'crit'
            || event.flavor === 'double' || event.flavor === 'execute';

          if (swung) {
            this.hero.play('attack', true);
            this.arc(heroX + 34, groundY - 44, FLAVOR_COLOR[event.flavor], 1);
          }
          if (event.damage > 0) {
            if (fx.alive) fx.anim.play('hurt', true);
            const big = event.flavor === 'crit' || event.flavor === 'execute';
            this.number(place.x, place.y - 58, event.damage.toLocaleString(),
              FLAVOR_COLOR[event.flavor], big ? 1.6 : 1);
            this.ring(place.x, place.y - 34, FLAVOR_COLOR[event.flavor], big ? 26 : 15);
            this.burst(place.x, place.y - 34, FLAVOR_COLOR[event.flavor], big ? 16 : 6);
            if (big) {
              this.shake = 1;
              this.flashScreen = event.flavor === 'execute' ? 0.5 : 0.28;
            }
          } else {
            this.number(place.x, place.y - 58, '·', '#9aa4b2', 0.9);
          }
          if (event.killed) {
            fx.alive = false;
            fx.anim.play('die', true);
            this.burst(place.x, place.y - 32, FLAVOR_COLOR[event.flavor], 20);
            this.ring(place.x, place.y - 30, '#ffffff', 34);
          }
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
          if (event.heal > 0) {
            this.number(heroX, groundY - 72, `+${event.heal.toLocaleString()}`, '#5fd17a', 1.2);
            this.ring(heroX, groundY - 40, '#5fd17a', 30);
            this.burst(heroX, groundY - 36, '#5fd17a', 12);
          } else if (event.damage > 0) {
            this.hero.play('attack', true);
            this.arc(heroX + 34, groundY - 44, '#b06ef2', 1);
            for (const enemy of snapshot.enemies) {
              const place = this.slotPlacement(enemy.slot);
              this.shockwave(place.x, place.y - 34, '#b06ef2');
            }
          }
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

        case 'loot':
          if (!event.autoSold) {
            this.beam(this.slotPlacement(0).x, groundY, RARITY_GLOW[event.item.rarity] ?? '#ffffff');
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

  private number(x: number, y: number, text: string, color: string, scale: number): void {
    if (!this.options.showDamageNumbers) return;
    // Cap the pool: a fast character can otherwise queue hundreds of labels a
    // second and spend the whole frame budget on text.
    if (this.numbers.length > 44) this.numbers.shift();
    this.numbers.push({
      x: x + (Math.random() * 18 - 9), y, text, color,
      age: 0, life: 0.9 + scale * 0.2, scale,
    });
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

  // -- drawing -----------------------------------------------------------
  render(dt: number, zoneId: string, heroTier: string, weaponArt: string | null): void {
    const ctx = this.ctx;
    const motion = this.options.reducedMotion ? 0 : 1;
    const decay = (v: number, rate: number) => Math.max(0, v - dt * rate);

    this.shake = decay(this.shake, 5);
    this.flashScreen = decay(this.flashScreen, 3.2);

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
    this.drawEffects(dt, 'under');
    for (let i = MAX_PACK - 1; i >= 0; i--) this.drawEnemy(i, motion);
    this.drawHero(heroTier, weaponArt);
    this.drawEffects(dt, 'over');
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

  private drawBackground(zoneId: string): void {
    const ctx = this.ctx;
    const zone = ZONE_BY_ID[zoneId] ?? ZONES[0];
    const g = this.groundY;

    const sky = getImage(zoneBand(zone.id, 'sky'));
    if (sky) {
      // Fit to width and sit the bottom edge on the horizon. Stretching to the
      // full stage squashes the sun into an ellipse on a portrait phone;
      // cover-fitting crops it out entirely.
      const dh = Math.ceil(sky.height * (this.w / sky.width));
      const top = g + 6 - dh;
      ctx.drawImage(sky, 0, top, this.w, dh);
      if (top > 0) ctx.drawImage(sky, 0, 0, sky.width, 1, 0, 0, this.w, top + 1);
    } else {
      ctx.fillStyle = '#141122';
      ctx.fillRect(0, 0, this.w, this.h);
    }

    this.drawBand(zoneBand(zone.id, 'far'), this.scroll * 0.12, g - 74);
    this.drawBand(zoneBand(zone.id, 'mid'), this.scroll * 0.34, g - 44);
    this.drawBand(zoneBand(zone.id, 'ground'), this.scroll * 1.0, g - 6, true);
  }

  private drawBand(path: string, offset: number, y: number, extendDown = false): void {
    const img = getImage(path);
    if (!img) return;
    const ctx = this.ctx;
    const start = -(offset % img.width);

    for (let x = start; x < this.w; x += img.width) {
      ctx.drawImage(img, Math.round(x), Math.round(y));
    }
    if (extendDown) {
      const bottom = Math.round(y) + img.height;
      const remaining = this.h - bottom;
      if (remaining > 0) {
        for (let x = start; x < this.w; x += img.width) {
          ctx.drawImage(img, 0, img.height - 1, img.width, 1,
            Math.round(x), bottom, img.width, remaining);
        }
      }
    }
  }

  private drawHero(tier: string, weaponArt: string | null): void {
    const ctx = this.ctx;
    const body = getImage(sprite(`hero_${tier}`));
    if (!body) return;

    const [sx, sy, sw, sh] = frameRect(this.hero.frame);
    const x = Math.round(this.heroX - SPRITE / 2);
    const y = Math.round(this.groundY - SPRITE);

    ctx.drawImage(body, sx, sy, sw, sh, x, y, SPRITE, SPRITE);
    if (weaponArt) {
      const weapon = getImage(sprite(`weapon_${weaponArt}`));
      // The weapon strip is posed from the same joints, so the same frame
      // index puts the blade in the hand without any runtime maths.
      if (weapon) ctx.drawImage(weapon, sx, sy, sw, sh, x, y, SPRITE, SPRITE);
    }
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
      ctx.globalAlpha = (1 - fx.anim.progress) * 0.7;
      ctx.globalCompositeOperation = 'lighter';
      ctx.translate(x + w, y);
      ctx.scale(-1, 1);
      ctx.drawImage(img, sx, sy, sw, sh, 0, 0, w, h);
      ctx.restore();
    }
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
    for (const n of this.numbers) {
      const t = n.age / n.life;
      const size = Math.round(lerp(9, 6, t) * n.scale);
      ctx.font = `bold ${size}px "Courier New", monospace`;
      ctx.globalAlpha = clamp(1 - t * t, 0, 1);
      ctx.fillStyle = '#0d0a16';
      ctx.fillText(n.text, Math.round(n.x) + 1, Math.round(n.y) + 1);
      ctx.fillStyle = n.color;
      ctx.fillText(n.text, Math.round(n.x), Math.round(n.y));
    }
    ctx.globalAlpha = 1;
  }
}
