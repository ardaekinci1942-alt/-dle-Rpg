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
}

export type ClipName = 'idle' | 'walk' | 'attack' | 'hurt' | 'die';

export const CLIPS: ClipDef[] = [
  { name: 'idle', frames: 4, fps: 6, loop: true },
  { name: 'walk', frames: 6, fps: 10, loop: true },
  { name: 'attack', frames: 5, fps: 14, loop: false },
  { name: 'hurt', frames: 2, fps: 12, loop: false },
  { name: 'die', frames: 5, fps: 10, loop: false },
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
    const duration = def.frames / def.fps;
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
    const def = BY_NAME[this.clip];
    const step = Math.min(def.frames - 1, Math.floor(this.elapsed * def.fps));
    return CLIP_OFFSET[this.clip] + step;
  }

  /** 0..1 through the current clip, for syncing effects to a swing. */
  get progress(): number {
    const def = BY_NAME[this.clip];
    return Math.min(1, this.elapsed / (def.frames / def.fps));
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
