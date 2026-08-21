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
import { getImage, sprite, zoneBand } from './assets';

const SPRITE = 96;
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

/** Per-slot animation state for one member of the pack. */
interface SlotFx {
  hit: number;
  flash: number;
  enter: number;
  death: number;
  /** Sprite last drawn here, so a corpse can fade after it leaves the pack. */
  spriteId: string | null;
  boss: boolean;
}

export interface StageOptions {
  reducedMotion: boolean;
  showDamageNumbers: boolean;
}

function newSlot(): SlotFx {
  return { hit: 0, flash: 0, enter: 0, death: 0, spriteId: null, boss: false };
}

export class BattleStage {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private scale = 1;
  private w = 320;
  private h = 180;

  private numbers: FloatingNumber[] = [];
  private particles: Particle[] = [];
  private slots: SlotFx[] = Array.from({ length: MAX_PACK }, newSlot);

  private heroLunge = 0;
  private heroFlash = 0;
  private shake = 0;
  private scroll = 0;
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

  /** Converts combat events into the visual effects that represent them. */
  push(events: CombatEvent[], snapshot: CombatSnapshot): void {
    const heroX = this.heroX;

    for (const event of events) {
      switch (event.t) {
        case 'heroHit': {
          const place = this.slotPlacement(event.slot);
          const fx = this.slots[clamp(event.slot, 0, MAX_PACK - 1)];
          if (event.flavor === 'hit' || event.flavor === 'crit' || event.flavor === 'double') {
            this.heroLunge = 1;
          }
          if (event.damage > 0) {
            fx.hit = 1;
            fx.flash = 1;
            const big = event.flavor === 'crit' || event.flavor === 'execute';
            this.number(place.x, place.y - 56, event.damage.toLocaleString(),
              FLAVOR_COLOR[event.flavor], big ? 1.55 : 1);
            this.burst(place.x, place.y - 34, FLAVOR_COLOR[event.flavor], big ? 14 : 5);
            if (big) this.shake = 1;
          } else {
            this.number(place.x, place.y - 56, '·', '#9aa4b2', 0.9);
          }
          if (event.killed) {
            fx.death = 0.001;
            this.burst(place.x, place.y - 30, FLAVOR_COLOR[event.flavor], 16);
          }
          break;
        }

        case 'enemyHit':
          if (event.dodged) {
            this.number(heroX, this.groundY - 56, '—', '#7fd4f0', 0.9);
          } else {
            this.heroFlash = 1;
            this.shake = Math.max(this.shake, 0.6);
            this.number(heroX, this.groundY - 56, `-${event.damage.toLocaleString()}`,
              event.blocked ? '#8fd4ff' : '#ff6b7f', 1);
            this.burst(heroX, this.groundY - 32, '#ff6b7f', 4);
          }
          break;

        case 'skill':
          if (event.heal > 0) {
            this.number(heroX, this.groundY - 70, `+${event.heal.toLocaleString()}`, '#5fd17a', 1.15);
            this.burst(heroX, this.groundY - 34, '#5fd17a', 10);
          } else if (event.damage > 0) {
            this.burst(this.slotPlacement(0).x, this.groundY - 34, '#b06ef2', 12);
          }
          break;

        case 'lifesteal':
          this.number(heroX + 16, this.groundY - 74, `+${event.amount}`, '#b2334a', 0.85);
          break;

        case 'levelUp':
          this.burst(heroX, this.groundY - 40, '#ffd45c', 30);
          this.number(heroX, this.groundY - 88, `LV ${event.level}`, '#ffd45c', 1.7);
          break;

        case 'spawn':
          for (let i = 0; i < MAX_PACK; i++) {
            const fx = this.slots[i];
            const id = event.enemyIds[i];
            if (id) {
              fx.enter = 1;
              fx.death = 0;
              fx.spriteId = id;
              fx.boss = event.boss;
            } else {
              fx.spriteId = null;
              fx.death = 0;
            }
          }
          break;

        default:
          break;
      }
    }

    // Keep slot identity in step with the live pack, so a corpse fading out
    // does not get replaced mid-animation by whoever shuffled forward.
    for (const enemy of snapshot.enemies) {
      const fx = this.slots[clamp(enemy.slot, 0, MAX_PACK - 1)];
      fx.spriteId = enemy.def.id;
      fx.boss = enemy.boss;
    }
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
  render(dt: number, snapshot: CombatSnapshot, zoneId: string, heroTier: string,
         weaponArt: string | null, time: number): void {
    const ctx = this.ctx;
    const motion = this.options.reducedMotion ? 0 : 1;
    const decay = (v: number, rate: number) => Math.max(0, v - dt * rate);

    this.heroLunge = decay(this.heroLunge, 4.5);
    this.heroFlash = decay(this.heroFlash, 6);
    this.shake = decay(this.shake, 5);
    this.scroll = (this.scroll + dt * 9 * motion) % 100000;

    for (const fx of this.slots) {
      fx.hit = decay(fx.hit, 5.5);
      fx.flash = decay(fx.flash, 7);
      fx.enter = decay(fx.enter, 3);
      if (fx.death > 0) {
        fx.death = Math.min(1, fx.death + dt * 3.2);
        if (fx.death >= 1) fx.spriteId = null;
      }
    }

    ctx.save();
    if (this.shake > 0 && motion) {
      ctx.translate(
        Math.round((Math.random() - 0.5) * this.shake * 4),
        Math.round((Math.random() - 0.5) * this.shake * 3),
      );
    }

    this.drawBackground(zoneId);
    // Back to front, so a nearer pack member overlaps the ones behind it.
    for (let i = MAX_PACK - 1; i >= 0; i--) this.drawEnemy(i, time, motion);
    this.drawHero(snapshot, heroTier, weaponArt, time, motion);
    this.drawParticles(dt);
    this.drawNumbers(dt);

    ctx.restore();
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

  private drawHero(snapshot: CombatSnapshot, tier: string, weaponArt: string | null,
                   time: number, motion: number): void {
    const ctx = this.ctx;
    const body = getImage(sprite(`hero_${tier}`));
    if (!body) return;

    const groundY = this.groundY;
    const bob = motion ? Math.sin(time * 2.4) * 1.6 : 0;
    const x = this.heroX - SPRITE / 2 + this.heroLunge * 12;
    const y = groundY - SPRITE + bob;

    ctx.save();
    if (snapshot.dead) {
      ctx.globalAlpha = 0.45;
      ctx.translate(this.heroX, groundY);
      ctx.rotate(-Math.PI / 2.2);
      ctx.translate(-this.heroX, -groundY);
    }

    ctx.drawImage(body, Math.round(x), Math.round(y));
    if (weaponArt) {
      const weapon = getImage(sprite(`weapon_${weaponArt}`));
      if (weapon) ctx.drawImage(weapon, Math.round(x), Math.round(y));
    }
    if (this.heroFlash > 0.01) {
      ctx.globalAlpha = this.heroFlash * 0.6;
      ctx.globalCompositeOperation = 'lighter';
      ctx.drawImage(body, Math.round(x), Math.round(y));
    }
    ctx.restore();
  }

  private drawEnemy(slot: number, time: number, motion: number): void {
    const fx = this.slots[slot];
    if (!fx.spriteId) return;
    const img = getImage(sprite(fx.spriteId));
    if (!img) return;

    const ctx = this.ctx;
    const place = this.slotPlacement(slot);
    // Bosses read as bosses by being drawn larger; the art itself stays 96px.
    const size = place.scale * (fx.boss ? 1.3 : 1);
    const bob = motion ? Math.sin(time * 2.0 + slot * 1.3) * 1.7 : 0;

    const w = SPRITE * size;
    const h = SPRITE * size;
    const x = place.x - w / 2 + fx.enter * 38 + fx.hit * 8;
    const y = place.y - h + bob;

    ctx.save();
    ctx.globalAlpha = (1 - fx.enter * 0.75) * (1 - fx.death)
      * (slot === 0 ? 1 : 0.92);          // back ranks sit slightly into the haze
    if (fx.death > 0) {
      ctx.translate(place.x, place.y);
      ctx.rotate(fx.death * 1.1);
      ctx.scale(1, 1 - fx.death * 0.5);
      ctx.translate(-place.x, -place.y);
    }

    // Enemies are authored facing right, same as the hero; mirror so the two
    // face each other.
    ctx.translate(x + w, y);
    ctx.scale(-1, 1);
    ctx.drawImage(img, 0, 0, img.width, img.height, 0, 0, w, h);
    ctx.restore();

    if (fx.flash > 0.01) {
      ctx.save();
      ctx.globalAlpha = fx.flash * 0.75;
      ctx.translate(x + w, y);
      ctx.scale(-1, 1);
      ctx.globalCompositeOperation = 'lighter';
      ctx.drawImage(img, 0, 0, img.width, img.height, 0, 0, w, h);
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
