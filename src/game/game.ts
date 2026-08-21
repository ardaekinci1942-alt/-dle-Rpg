/**
 * The orchestrator.
 *
 * Owns the save, the simulation and the clock, and is the only thing the UI
 * talks to. Two rules keep it honest:
 *
 *   - Simulation time advances in fixed 100 ms steps from an accumulator, so a
 *     dropped frame, a slow phone or a throttled background tab all produce
 *     the same number of ticks as a smooth one. Rendering may stutter; the
 *     game never runs slower or faster.
 *   - Everything the player earns happens inside `Simulation`. This class only
 *     schedules it, saves it, and announces it.
 */

import { Emitter } from '../core/events';
import { Rng } from '../core/rng';
import { type SaveStore, createStore, decodeSave, encodeSave } from '../core/storage';
import { setLanguage } from '../i18n';
import { type CombatEvent, Simulation, TICK_MS } from './combat';
import { type OfflineReport, applyOffline } from './offline';
import { refreshShop, shopNeedsRefresh } from './shop';
import { refillQuests } from './quests';
import { BEAT_BY_ZONE, EPILOGUE, PROLOGUE, type StoryBeat } from '../data/story';
import { isRunComplete } from '../data/zones';
import { type GameState, type Language, SAVE_KEY, createState, migrate } from './state';

/** How often the save is written while playing. */
const AUTOSAVE_MS = 10_000;
/**
 * Ceiling on catch-up inside a single frame. A tab restored after minutes of
 * throttling must not try to simulate all of it synchronously and freeze the
 * first frame; anything beyond this is handled by the offline path instead.
 */
const MAX_CATCHUP_MS = 5_000;

export interface GameEvents {
  /** Fired every simulation tick batch, with everything that happened. */
  tick: { events: CombatEvent[]; dt: number };
  /** Fired after any change the UI should redraw for. */
  changed: void;
  /** A chapter card the shell should present. */
  story: StoryBeat;
  saved: void;
  offline: OfflineReport;
}

export class Game {
  readonly emitter = new Emitter<GameEvents>();
  state: GameState;
  sim: Simulation;

  private store: SaveStore;
  private raf = 0;
  private accumulator = 0;
  private lastFrame = 0;
  private sinceSave = 0;
  private running = false;
  /**
   * Writes are refused until the player has actually entered a run.
   *
   * If a stored save cannot be read, `load()` falls back to a fresh state. The
   * page's `pagehide` handler would then persist that empty state the moment
   * the player closed the tab at the title screen, overwriting a save that was
   * merely unreadable by this build rather than genuinely lost. Nothing is
   * written until Continue or New Game is pressed.
   */
  private canPersist = false;

  private constructor(state: GameState, store: SaveStore) {
    this.state = state;
    this.store = store;
    this.sim = new Simulation(state, new Rng(state.rngState));
    setLanguage(state.settings.lang);
  }

  // -- lifecycle ---------------------------------------------------------
  static async load(): Promise<{ game: Game; isNew: boolean }> {
    const store = createStore();
    const raw = await store.get(SAVE_KEY);
    const parsed = raw ? decodeSave(raw) : null;
    const migrated = parsed ? migrate(parsed) : null;

    if (migrated) return { game: new Game(migrated, store), isNew: false };
    return { game: new Game(createState(), store), isNew: true };
  }

  /** Discards the current run and starts over. */
  async reset(lang: Language, name?: string): Promise<void> {
    this.canPersist = true;
    this.state = createState(lang, name);
    this.sim = new Simulation(this.state, new Rng(this.state.rngState));
    setLanguage(lang);
    await this.save();
    this.emitter.emit('changed', undefined);
  }

  /**
   * Runs offline catch-up and the shop's scheduled refresh.
   *
   * Called once after load, and again whenever the app returns to the
   * foreground, since a backgrounded mobile app stops getting frames long
   * before the OS bothers to tell it anything.
   */
  catchUp(now = Date.now()): OfflineReport | null {
    this.canPersist = true;
    const report = applyOffline(this.state, now);
    this.sim = new Simulation(this.state, new Rng(this.state.rngState));

    if (shopNeedsRefresh(this.state, now)) refreshShop(this.state, now);
    refillQuests(this.state);
    if (report) this.emitter.emit('offline', report);
    this.emitter.emit('changed', undefined);
    return report;
  }

  start(): void {
    if (this.running) return;
    this.running = true;
    this.lastFrame = performance.now();
    this.accumulator = 0;
    const frame = (time: number) => {
      if (!this.running) return;
      this.step(time);
      this.raf = requestAnimationFrame(frame);
    };
    this.raf = requestAnimationFrame(frame);
  }

  stop(): void {
    this.running = false;
    if (this.raf) cancelAnimationFrame(this.raf);
    this.raf = 0;
  }

  private step(time: number): void {
    const dt = Math.min(time - this.lastFrame, MAX_CATCHUP_MS);
    this.lastFrame = time;
    this.accumulator += dt;

    const events: CombatEvent[] = [];
    let ticks = 0;
    while (this.accumulator >= TICK_MS) {
      this.accumulator -= TICK_MS;
      this.sim.tick(events);
      ticks++;
    }

    if (ticks > 0) {
      this.sim.persistRng();
      this.emitter.emit('tick', { events, dt });
    }

    const now = Date.now();
    if (shopNeedsRefresh(this.state, now)) {
      refreshShop(this.state, now);
      this.emitter.emit('changed', undefined);
    }
    if (refillQuests(this.state)) this.emitter.emit('changed', undefined);

    const beat = this.pendingBeat();
    if (beat) {
      this.markBeatSeen(beat);
      this.emitter.emit('story', beat);
    }

    this.sinceSave += dt;
    if (this.sinceSave >= AUTOSAVE_MS) {
      this.sinceSave = 0;
      void this.save();
    }
  }

  // -- persistence -------------------------------------------------------
  async save(): Promise<void> {
    if (!this.canPersist) return;
    this.state.lastSeen = Date.now();
    this.sim.persistRng();
    await this.store.set(SAVE_KEY, encodeSave(this.state));
    this.emitter.emit('saved', undefined);
  }

  exportSave(): string {
    this.sim.persistRng();
    this.state.lastSeen = Date.now();
    return encodeSave(this.state);
  }

  async importSave(code: string): Promise<boolean> {
    const migrated = migrate(decodeSave(code));
    if (!migrated) return false;
    this.canPersist = true;
    this.state = migrated;
    this.sim = new Simulation(this.state, new Rng(this.state.rngState));
    setLanguage(this.state.settings.lang);
    await this.save();
    this.emitter.emit('changed', undefined);
    return true;
  }

  /**
   * The story card owed to the player right now, if any.
   *
   * Read from state rather than fired on the travel event, so a beat missed
   * because the app was closed mid-journey still plays on the next launch.
   */
  pendingBeat(): StoryBeat | null {
    const seen = new Set(this.state.seenBeats);
    if (!seen.has('prologue')) return PROLOGUE;

    if (isRunComplete(this.state.progress.highestZone, this.state.progress.highestStage)
        && !seen.has('epilogue')) {
      return EPILOGUE;
    }

    const beat = BEAT_BY_ZONE[this.state.progress.zone];
    return beat && !seen.has(beat.zone) ? beat : null;
  }

  markBeatSeen(beat: StoryBeat): void {
    const key = beat.chapter === 0 ? 'prologue' : beat.chapter === 9 ? 'epilogue' : beat.zone;
    if (!this.state.seenBeats.includes(key)) this.state.seenBeats.push(key);
  }

  /** Signals that gear, talents or settings changed and the UI should redraw. */
  touch(): void {
    this.sim.invalidate();
    this.emitter.emit('changed', undefined);
  }
}
