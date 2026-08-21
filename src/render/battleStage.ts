/**
 * The battle stage.
 *
 * Draws the fight on a pixel-scaled canvas: four parallax bands, the hero, the
 * current enemy, and the transient effects that make an auto-battler feel like
 * something is happening.
 *
 * There is exactly one sprite per character and no animation frames. Movement
 * is entirely procedural - a breathing bob, a lunge on each swing, a squash on
 * impact, a flash when hit, a fade on death. For a game whose whole cast is
 * generated from code, that is the difference between forty sprites and four
 * hundred, and it reads better than a two-frame loop anyway.
 */

import { clamp, lerp } from '../core/format';
import type { CombatEvent, CombatSnapshot } from '../game/combat';
import { ZONE_BY_ID, ZONES } from '../data/zones';
import { getImage, sprite, zoneBand } from './assets';

const SPRITE = 64;
/**
 * Target logical width, used to choose an integer pixel scale.
 *
 * Width rather than height, because height is what varies wildly between a
 * phone in portrait and a desktop window: scaling off it makes a tall narrow
 * screen pick a huge factor and squeeze the scene into a sliver. Aiming for
 * roughly this many logical pixels across keeps two 64px characters and the
 * space between them framed the same way everywhere.
 */
const LOGICAL_W = 190;
/** Above this the pixels get chunky without adding anything. */
const MAX_SCALE = 4;
/** Where the characters stand, as a fraction of the logical height. */
const GROUND_FRACTION = 0.78;

interface FloatingNumber {
  x: number;
  y: number;
  text: string;
  color: string;
  age: number;
  life: number;
  scale: number;
}

interface Particle {
  x: number; y: number; vx: number; vy: number;
  age: number; life: number; color: string; size: number;
}

export interface StageOptions {
  reducedMotion: boolean;
  showDamageNumbers: boolean;
}

export class BattleStage {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private scale = 1;
  private w = 320;
  private h = 180;

  private numbers: FloatingNumber[] = [];
  private particles: Particle[] = [];

  /** Animation drivers, all in the 0..1 range and decayed each frame. */
  private heroLunge = 0;
  private heroFlash = 0;
  private enemyHit = 0;
  private enemyFlash = 0;
  private enemyEnter = 1;
  private enemyDeath = 0;
  private shake = 0;
  private scroll = 0;
  private lastEnemyId: string | null = null;

  /**
   * The ground line, in logical pixels.
   *
   * Derived from the current logical height rather than fixed, so the stage
   * composes correctly whether it is a short strip on a phone or a tall panel
   * on a desktop.
   */
  private get groundY(): number {
    return Math.round(this.h * GROUND_FRACTION);
  }

  options: StageOptions = { reducedMotion: false, showDamageNumbers: true };

  private observer: ResizeObserver | null = null;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    const ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx) throw new Error('2d canvas context unavailable');
    this.ctx = ctx;

    // The canvas is measured from its layout box, which is zero until it is in
    // the document - and it is constructed before then. A ResizeObserver
    // covers that first layout as well as window resizes and device rotation,
    // so the backing store is never left at its 1x1 fallback.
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

  /**
   * Matches the backing store to the element.
   *
   * The stage is drawn at an integer pixel scale and the *logical* size flexes
   * to fill whatever is left, so a phone and an ultrawide monitor both get
   * crisp pixels and a sensible field of view instead of letterbox bars.
   */
  resize(): void {
    const rect = this.canvas.getBoundingClientRect();
    if (rect.width < 2 || rect.height < 2) return;   // not laid out yet
    const cssW = rect.width;
    const cssH = rect.height;
    const dpr = Math.min(window.devicePixelRatio || 1, 3);

    this.scale = Math.max(1, Math.min(MAX_SCALE, Math.floor(cssW / LOGICAL_W)));
    this.w = Math.max(180, Math.round(cssW / this.scale));
    this.h = Math.max(110, Math.round(cssH / this.scale));

    this.canvas.width = Math.round(cssW * dpr);
    this.canvas.height = Math.round(cssH * dpr);
    this.ctx.setTransform(1, 0, 0, 1, 0, 0);
    this.ctx.scale((cssW * dpr) / this.w, (cssH * dpr) / this.h);
    this.ctx.imageSmoothingEnabled = false;
  }

  /** Converts combat events into the visual effects that represent them. */
  push(events: CombatEvent[], snapshot: CombatSnapshot): void {
    const heroX = this.heroX;
    const enemyX = this.enemyX;
    const groundY = this.groundY;

    for (const event of events) {
      switch (event.t) {
        case 'heroHit':
          this.heroLunge = 1;
          if (event.damage > 0) {
            this.enemyHit = 1;
            this.enemyFlash = 1;
            this.number(enemyX, groundY - 46, event.damage.toLocaleString(),
              event.crit ? '#ffd45c' : '#ffffff', event.crit ? 1.5 : 1);
            this.burst(enemyX, groundY - 30, event.crit ? '#ffd45c' : '#e8e0d0', event.crit ? 12 : 5);
            if (event.crit) this.shake = 1;
          } else {
            this.number(enemyX, groundY - 46, '·', '#9aa4b2', 0.9);
          }
          if (event.killed) this.enemyDeath = 1;
          break;

        case 'enemyHit':
          if (event.dodged) {
            this.number(heroX, groundY - 46, '—', '#7fd4f0', 0.9);
          } else {
            this.heroFlash = 1;
            this.shake = Math.max(this.shake, 0.6);
            this.number(heroX, groundY - 46, `-${event.damage.toLocaleString()}`,
              event.blocked ? '#8fd4ff' : '#ff6b7f', 1);
            this.burst(heroX, groundY - 28, '#ff6b7f', 4);
          }
          break;

        case 'skill':
          if (event.heal > 0) {
            this.number(heroX, groundY - 58, `+${event.heal.toLocaleString()}`, '#5fd17a', 1.1);
            this.burst(heroX, groundY - 30, '#5fd17a', 8);
          } else if (event.damage > 0) {
            this.burst(enemyX, groundY - 30, '#b06ef2', 10);
          }
          break;

        case 'lifesteal':
          this.number(heroX + 14, groundY - 60, `+${event.amount}`, '#b2334a', 0.85);
          break;

        case 'levelUp':
          this.burst(heroX, groundY - 34, '#ffd45c', 26);
          this.number(heroX, groundY - 72, `LV ${event.level}`, '#ffd45c', 1.6);
          break;

        case 'spawn':
          this.enemyEnter = 1;
          this.enemyDeath = 0;
          this.lastEnemyId = event.enemyId;
          break;

        default:
          break;
      }
    }
    if (snapshot.enemy) this.lastEnemyId = snapshot.enemy.def.id;
  }

  private get heroX(): number {
    return Math.round(this.w * 0.3);
  }

  private get enemyX(): number {
    return Math.round(this.w * 0.7);
  }

  private number(x: number, y: number, text: string, color: string, scale: number): void {
    if (!this.options.showDamageNumbers) return;
    // Cap the pool: a very fast character can otherwise queue hundreds of
    // labels a second and spend the whole frame budget on text.
    if (this.numbers.length > 40) this.numbers.shift();
    this.numbers.push({
      x: x + (Math.random() * 16 - 8), y, text, color,
      age: 0, life: 0.9 + scale * 0.2, scale,
    });
  }

  private burst(x: number, y: number, color: string, count: number): void {
    if (this.options.reducedMotion) return;
    if (this.particles.length > 160) return;
    for (let i = 0; i < count; i++) {
      const angle = Math.random() * Math.PI * 2;
      const speed = 20 + Math.random() * 55;
      this.particles.push({
        x, y,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed - 25,
        age: 0, life: 0.35 + Math.random() * 0.4,
        color, size: 1 + Math.round(Math.random() * 1.6),
      });
    }
  }

  // -- drawing -----------------------------------------------------------
  render(dt: number, snapshot: CombatSnapshot, zoneId: string, heroTier: string,
         weaponArt: string | null, time: number): void {
    const ctx = this.ctx;
    const motion = this.options.reducedMotion ? 0 : 1;

    // decay every driver on a time basis so the feel is frame-rate independent
    const decay = (v: number, rate: number) => Math.max(0, v - dt * rate);
    this.heroLunge = decay(this.heroLunge, 4.5);
    this.heroFlash = decay(this.heroFlash, 6);
    this.enemyHit = decay(this.enemyHit, 5.5);
    this.enemyFlash = decay(this.enemyFlash, 7);
    this.enemyEnter = decay(this.enemyEnter, 3);
    this.enemyDeath = this.enemyDeath > 0 ? Math.min(1, this.enemyDeath + dt * 4) : 0;
    this.shake = decay(this.shake, 5);
    this.scroll = (this.scroll + dt * 9 * motion) % 100000;

    ctx.save();
    if (this.shake > 0 && motion) {
      ctx.translate(
        Math.round((Math.random() - 0.5) * this.shake * 4),
        Math.round((Math.random() - 0.5) * this.shake * 3),
      );
    }

    this.drawBackground(zoneId);
    this.drawHero(snapshot, heroTier, weaponArt, time, motion);
    this.drawEnemy(snapshot, time, motion);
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
      // Fit the sky to the stage width and sit its bottom edge on the horizon.
      // Stretching it to the full stage would squash the sun into an ellipse
      // on a portrait phone; cover-fitting it would crop the sun out entirely.
      // Whatever is left above gets the sky's own top row extended upward, so
      // a tall stage reads as more sky rather than as a flat blue slab.
      const dh = Math.ceil(sky.height * (this.w / sky.width));
      const top = g + 6 - dh;
      ctx.drawImage(sky, 0, top, this.w, dh);
      if (top > 0) {
        ctx.drawImage(sky, 0, 0, sky.width, 1, 0, 0, this.w, top + 1);
      }
    } else {
      ctx.fillStyle = '#141122';
      ctx.fillRect(0, 0, this.w, this.h);
    }

    // Each band scrolls at its own rate; the ratios are what sell the depth.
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

    // The ground band is shorter than the space beneath it on a tall stage.
    // Stretching its bottom row to the edge fills the gap with exactly the
    // right colour, instead of leaving a strip of sky under the player's feet.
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

    const dead = snapshot.dead;
    const groundY = this.groundY;
    const bob = motion ? Math.sin(time * 2.4) * 1.4 : 0;
    const lunge = this.heroLunge * 10;
    const x = this.heroX - SPRITE / 2 + lunge;
    const y = groundY - SPRITE + bob;

    ctx.save();
    if (dead) {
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

    if (this.heroFlash > 0.01) this.flash(body, x, y, this.heroFlash, '#ff6b7f');
    ctx.restore();
  }

  private drawEnemy(snapshot: CombatSnapshot, time: number, motion: number): void {
    const enemy = snapshot.enemy;
    const id = enemy?.def.id ?? this.lastEnemyId;
    if (!id) return;

    const img = getImage(sprite(id));
    if (!img) return;
    const ctx = this.ctx;

    // Bosses read as bosses by being drawn larger; the art itself stays 64px.
    const size = enemy?.boss ? 1.35 : 1;
    const bob = motion ? Math.sin(time * 2.0 + 1.2) * 1.6 : 0;
    const enterSlide = this.enemyEnter * 34;
    const recoil = this.enemyHit * 7;

    const groundY = this.groundY;
    const w = SPRITE * size;
    const h = SPRITE * size;
    const x = this.enemyX - w / 2 + enterSlide + recoil;
    const y = groundY - h + bob;

    ctx.save();
    ctx.globalAlpha = (1 - this.enemyEnter * 0.75) * (1 - this.enemyDeath);
    if (this.enemyDeath > 0) {
      ctx.translate(this.enemyX, groundY);
      ctx.rotate(this.enemyDeath * 1.1);
      ctx.scale(1, 1 - this.enemyDeath * 0.5);
      ctx.translate(-this.enemyX, -groundY);
    }

    // Enemies are authored facing right, same as the hero; mirror so the two
    // face each other.
    ctx.translate(x + w, y);
    ctx.scale(-1, 1);
    ctx.drawImage(img, 0, 0, img.width, img.height, 0, 0, w, h);
    ctx.restore();

    if (this.enemyFlash > 0.01) {
      ctx.save();
      ctx.globalAlpha = this.enemyFlash * 0.75;
      ctx.translate(x + w, y);
      ctx.scale(-1, 1);
      ctx.globalCompositeOperation = 'lighter';
      ctx.drawImage(img, 0, 0, img.width, img.height, 0, 0, w, h);
      ctx.restore();
    }
  }

  private flash(img: HTMLImageElement, x: number, y: number, strength: number, _color: string): void {
    const ctx = this.ctx;
    ctx.save();
    ctx.globalAlpha = strength * 0.6;
    ctx.globalCompositeOperation = 'lighter';
    ctx.drawImage(img, Math.round(x), Math.round(y));
    ctx.restore();
  }

  private drawParticles(dt: number): void {
    const ctx = this.ctx;
    for (const p of this.particles) {
      p.age += dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vy += 190 * dt;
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
      n.y -= dt * 26;
    }
    this.numbers = this.numbers.filter((n) => n.age < n.life);

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (const n of this.numbers) {
      const t = n.age / n.life;
      const size = Math.round(lerp(7, 5, t) * n.scale);
      ctx.font = `${size}px "Courier New", monospace`;
      ctx.globalAlpha = clamp(1 - t * t, 0, 1);
      ctx.fillStyle = '#0d0a16';
      ctx.fillText(n.text, Math.round(n.x) + 1, Math.round(n.y) + 1);
      ctx.fillStyle = n.color;
      ctx.fillText(n.text, Math.round(n.x), Math.round(n.y));
    }
    ctx.globalAlpha = 1;
  }
}
