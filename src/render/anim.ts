/**
 * Sprite animation.
 *
 * Every creature ships as one horizontal spritesheet holding the same clip
 * list in the same order, so playing an animation is picking a source
 * rectangle. The clip table below must match `CLIPS` in `tools/art/forge.py`;
 * `tests/assets.test.ts` reads the generated manifest and fails if they drift.
 */

export interface ClipDef {
  name: ClipName;
  frames: number;
  fps: number;
  loop: boolean;
  /**
   * How long each frame is held, as a multiple of the clip's base frame.
   *
   * A clip played at a flat rate is a metronome, and a swing that gives its
   * impact the same seventy-one milliseconds as its wind-up has no weight at
   * all. The shape that reads as a strike is quick in, *held* on contact, and
   * loose on the way out - a hold of two and a half on the impact frame, not
   * a faster clip. Omitted means every frame is even, which is what a walk
   * cycle wants.
   */
  holds?: number[];
}

export type ClipName = 'idle' | 'walk' | 'attack' | 'hurt' | 'die';

export const CLIPS: ClipDef[] = [
  // Breathing pauses at the top and bottom of its arc rather than sliding
  // evenly between them.
  { name: 'idle', frames: 4, fps: 6, loop: true, holds: [1.35, 0.8, 1.35, 0.8] },
  { name: 'walk', frames: 6, fps: 10, loop: true },
  // Wind-up, strike, hold, recover: ~95ms into the swing, 185ms on contact,
  // and the follow-through carries the rest.
  { name: 'attack', frames: 5, fps: 14, loop: false, holds: [1.3, 1.3, 2.6, 1.0, 1.4] },
  // A flinch lands hard and lets go.
  { name: 'hurt', frames: 2, fps: 12, loop: false, holds: [1.7, 0.9] },
  // Gives way, then settles.
  { name: 'die', frames: 5, fps: 10, loop: false, holds: [0.8, 0.85, 1.1, 1.35, 2.1] },
];

/** Frame index where each clip starts inside the strip. */
export const CLIP_OFFSET: Record<ClipName, number> = (() => {
  const out = {} as Record<ClipName, number>;
  let index = 0;
  for (const clip of CLIPS) {
    out[clip.name] = index;
    index += clip.frames;
  }
  return out;
})();

export const FRAME_COUNT = CLIPS.reduce((sum, c) => sum + c.frames, 0);
/**
 * One frame of a creature strip, in source pixels.
 *
 * The art pipeline supersamples characters, so a frame is 96 logical units
 * rendered into this many pixels. The stage draws them back down to their
 * logical size; the extra pixels are what stop the ink line reading as a
 * staircase.
 */
export const FRAME_SIZE = 192;

/** The size a frame occupies on the stage, in the renderer's logical pixels. */
export const FRAME_UNITS = 96;

const BY_NAME: Record<ClipName, ClipDef> = Object.fromEntries(
  CLIPS.map((c) => [c.name, c]),
) as Record<ClipName, ClipDef>;

/**
 * When each frame ends, in seconds from the start of its clip.
 *
 * Built once. The animator looks up a frame by walking this, so a held frame
 * costs exactly the time it is held and the clip's total length grows with
 * it - which is the point: a strike that pauses on contact is a longer strike.
 */
const TIMELINE: Record<ClipName, { ends: number[]; total: number }> =
  Object.fromEntries(CLIPS.map((c) => {
    const base = 1 / c.fps;
    const ends: number[] = [];
    let at = 0;
    for (let i = 0; i < c.frames; i++) {
      at += base * (c.holds?.[i] ?? 1);
      ends.push(at);
    }
    return [c.name, { ends, total: at }];
  })) as Record<ClipName, { ends: number[]; total: number }>;

/**
 * Priority decides which animation wins when two want to play at once.
 *
 * Without it a character being hit every tick never finishes a swing, and a
 * dying one snaps back to idle on the next incoming hit.
 */
const PRIORITY: Record<ClipName, number> = {
  die: 4, hurt: 2, attack: 3, walk: 1, idle: 0,
};

export class Animator {
  clip: ClipName = 'idle';
  private elapsed = 0;
  private finished = false;
  /** Clip to fall back to when a one-shot ends. */
  private base: ClipName = 'idle';

  /**
   * Requests a clip. A lower-priority request is ignored while a one-shot of
   * higher priority is still running.
   */
  play(name: ClipName, restart = false): void {
    if (name === this.clip && !restart) return;
    const current = BY_NAME[this.clip];
    if (!this.finished && !current.loop && PRIORITY[name] < PRIORITY[this.clip]) return;

    this.clip = name;
    this.elapsed = 0;
    this.finished = false;
  }

  /** Sets the looping clip a one-shot returns to. */
  setBase(name: ClipName): void {
    this.base = name;
    if (BY_NAME[this.clip].loop && this.clip !== name) this.play(name);
  }

  update(dt: number): void {
    const def = BY_NAME[this.clip];
    this.elapsed += dt;
    const duration = TIMELINE[this.clip].total;
    if (this.elapsed < duration) return;

    if (def.loop) {
      this.elapsed %= duration;
    } else if (!this.finished) {
      this.finished = true;
      this.elapsed = duration;
      if (this.clip !== 'die') this.play(this.base, true);
    }
  }

  get dead(): boolean {
    return this.clip === 'die' && this.finished;
  }

  /** Index into the strip for the current moment. */
  get frame(): number {
    const { ends } = TIMELINE[this.clip];
    let step = 0;
    while (step < ends.length - 1 && this.elapsed >= ends[step]) step++;
    return CLIP_OFFSET[this.clip] + step;
  }

  /** 0..1 through the current clip, for syncing effects to a swing. */
  get progress(): number {
    return Math.min(1, this.elapsed / TIMELINE[this.clip].total);
  }

  reset(name: ClipName = 'idle'): void {
    this.clip = name;
    this.base = name;
    this.elapsed = 0;
    this.finished = false;
  }
}

/** Source rectangle for a frame inside a strip. */
export function frameRect(frame: number): [number, number, number, number] {
  return [frame * FRAME_SIZE, 0, FRAME_SIZE, FRAME_SIZE];
}
