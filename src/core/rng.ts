/**
 * Deterministic pseudo-randomness.
 *
 * The whole simulation draws from a seeded stream rather than `Math.random`
 * so that a save file replays identically: offline progress computed on a
 * phone has to agree with the same save opened on desktop, and a bug report
 * with a seed has to be reproducible.
 */

export class Rng {
  private s: number;

  constructor(seed: number) {
    // Force to a non-zero uint32; mulberry32 degenerates on a zero state.
    this.s = (seed >>> 0) || 0x9e3779b9;
  }

  /** Raw uint32 step (mulberry32). */
  private next(): number {
    this.s = (this.s + 0x6d2b79f5) >>> 0;
    let t = this.s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return (t ^ (t >>> 14)) >>> 0;
  }

  /** Uniform in [0, 1). */
  float(): number {
    return this.next() / 4294967296;
  }

  /** Uniform in [min, max). */
  range(min: number, max: number): number {
    return min + this.float() * (max - min);
  }

  /** Uniform integer in [min, max] inclusive. */
  int(min: number, max: number): number {
    if (max < min) return min;
    return min + Math.floor(this.float() * (max - min + 1));
  }

  /** True with probability p. */
  chance(p: number): boolean {
    return this.float() < p;
  }

  pick<T>(items: readonly T[]): T {
    return items[Math.floor(this.float() * items.length)];
  }

  /** Weighted pick. Entries with weight <= 0 are skipped. */
  weighted<T>(entries: readonly (readonly [T, number])[]): T {
    let total = 0;
    for (const [, w] of entries) if (w > 0) total += w;
    if (total <= 0) return entries[0][0];
    let roll = this.float() * total;
    for (const [value, w] of entries) {
      if (w <= 0) continue;
      roll -= w;
      if (roll <= 0) return value;
    }
    return entries[entries.length - 1][0];
  }

  /** Fisher-Yates, in place. */
  shuffle<T>(items: T[]): T[] {
    for (let i = items.length - 1; i > 0; i--) {
      const j = this.int(0, i);
      [items[i], items[j]] = [items[j], items[i]];
    }
    return items;
  }

  /**
   * A roll biased toward the low end. `power` > 1 makes high rolls rarer,
   * which is what makes a max-rolled affix feel like an event.
   */
  skewed(power = 2): number {
    return Math.pow(this.float(), power);
  }

  /** Current internal state, for persisting a stream across sessions. */
  get state(): number {
    return this.s;
  }

  set state(v: number) {
    this.s = (v >>> 0) || 0x9e3779b9;
  }

  fork(salt: number): Rng {
    return new Rng((this.s ^ Math.imul(salt, 0x85ebca6b)) >>> 0);
  }
}

/** Seed derived from the clock, for brand-new save files. */
export function freshSeed(): number {
  return (Date.now() ^ Math.floor(Math.random() * 0xffffffff)) >>> 0;
}

/** Stable 32-bit hash of a string; used to derive per-entity sub-seeds. */
export function hashString(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}
