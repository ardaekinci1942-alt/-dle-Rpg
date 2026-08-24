/**
 * The developer panel.
 *
 * A drawer over the game with a speed control and direct edits to the save.
 * Its whole reason for existing is that the things worth checking - whether
 * zone six is beatable, whether the gold sinks keep up after four hours,
 * whether a mythic drop reads correctly - take hours to reach honestly and
 * seconds to reach from here.
 *
 * It is off unless `settings.devMode` is on, and the close button turns it
 * off, so a shipped build never shows it by accident. Everything it does goes
 * through `src/game/devtools`, which only writes shapes the game could have
 * written itself.
 */

import { fmt, fmtDuration } from '../core/format';
import { RARITIES, type Rarity } from '../data/items';
import { ZONES } from '../data/zones';
import { MAX_LEVEL } from '../game/character';
import * as dev from '../game/devtools';
import type { Game } from '../game/game';
import { t, tKey } from '../i18n';
import { toast } from './components';
import { h, replace } from './dom';

/** The speed rungs, in the order they appear. 0 is the pause chip. */
const SPEEDS = [1, 2, 5, 10, 25, 100, 1000] as const;

type DevTab = 'speed' | 'hero' | 'loot' | 'world';

const TABS: { id: DevTab; label: () => string }[] = [
  { id: 'speed', label: () => t('dev.tab.speed') },
  { id: 'hero', label: () => t('dev.tab.hero') },
  { id: 'loot', label: () => t('dev.tab.loot') },
  { id: 'world', label: () => t('dev.tab.world') },
];

/** How often the telemetry read-out redraws. Ticks fire far faster than this. */
const READOUT_MS = 400;

export class DevPanel {
  readonly launcher: HTMLElement;
  readonly el: HTMLElement;

  private game: Game;
  private body: HTMLElement;
  private tabbar: HTMLElement;
  private readout: HTMLElement;
  private tab: DevTab = 'speed';
  private open = false;
  private lastReadout = 0;
  /** The weapon `gearUp` hands out, so bows and staves can be tested. */
  private weapon = 'sword';

  constructor(game: Game) {
    this.game = game;

    // Lives in the top bar, not floating over the corner: the corner is where
    // the battle screen keeps Travel, and a button parked on top of another
    // button reads as the panel refusing to open.
    this.launcher = h('button', {
      class: 'dev-launcher',
      title: t('dev.title'),
      onclick: () => this.toggle(),
    }, '⚡');

    this.tabbar = h('div', { class: 'dev-tabs' });
    this.body = h('div', { class: 'dev-body' });
    this.readout = h('div', { class: 'dev-readout' });

    this.el = h('aside', { class: 'dev-panel' },
      h('div', { class: 'dev-head' },
        h('span', { class: 'dev-title' }, t('dev.title')),
        // Closing the drawer only closes the drawer. Switching the panel off
        // for good is the button in the footer, because a mis-hit on a close
        // control should not take the tool away until someone finds the
        // setting that brings it back.
        h('button', {
          class: 'btn ghost small',
          title: t('dev.hide'),
          onclick: () => this.toggle(),
        }, '✕'),
      ),
      this.tabbar,
      this.readout,
      this.body,
      h('div', { class: 'dev-foot' },
        h('span', { class: 'tiny faint' }, t('dev.warning')),
        h('button', { class: 'btn ghost small', onclick: () => this.disable() }, t('dev.disable')),
      ),
    );

    game.emitter.on('tick', () => this.renderReadout());
    game.emitter.on('changed', () => { if (this.open) this.renderBody(); });
    this.renderTabs();
    this.renderBody();
    this.renderReadout(true);
  }

  // -- visibility --------------------------------------------------------
  toggle(): void {
    this.open = !this.open;
    this.el.classList.toggle('open', this.open);
    // The drawer covers the corner the launcher sits in, so an open panel has
    // to take the launcher away or the button becomes unclickable.
    this.launcher.classList.toggle('stowed', this.open);
    if (this.open) {
      this.renderBody();
      this.renderReadout(true);
    }
  }

  /** Turns the panel off entirely and restores real time. */
  private disable(): void {
    this.open = false;
    this.el.classList.remove('open');
    this.launcher.classList.remove('stowed');
    this.game.speed = 1;
    this.game.paused = false;
    this.game.state.settings.devMode = false;
    this.game.touch();
  }

  /** Reflects `settings.devMode`; hides the launcher along with the drawer. */
  setEnabled(enabled: boolean): void {
    this.launcher.classList.toggle('hidden', !enabled);
    if (!enabled) {
      this.open = false;
      this.el.classList.remove('open');
      this.launcher.classList.remove('stowed');
    }
  }

  /** Re-applies every string after a language change. */
  refreshLanguage(): void {
    this.renderTabs();
    this.renderBody();
    this.renderReadout(true);
  }

  // -- chrome ------------------------------------------------------------
  private renderTabs(): void {
    replace(this.tabbar, ...TABS.map((tab) =>
      h('button', {
        class: `chip ${this.tab === tab.id ? 'active' : ''}`,
        onclick: () => { this.tab = tab.id; this.renderTabs(); this.renderBody(); },
      }, tab.label())));
  }

  private renderReadout(force = false): void {
    const now = performance.now();
    if (!force && (!this.open || now - this.lastReadout < READOUT_MS)) return;
    this.lastReadout = now;

    const tel = this.game.getTelemetry();
    const stat = (label: string, value: string, className = '') =>
      h('div', { class: `dev-stat ${className}` },
        h('span', { class: 'tiny faint' }, label),
        h('span', { class: 'num' }, value));

    replace(this.readout,
      // Game time first: at a thousand times speed the whole point is watching
      // days go by, and a speed multiplier means nothing without the clock it
      // is multiplying.
      stat(t('dev.playtime'), fmtDuration(this.game.state.playtimeMs), 'wide'),
      stat(t('dev.tps'), String(tel.ticksPerSecond), tel.throttled ? 'warn' : ''),
      stat(t('dev.fps'), String(tel.fps)),
      stat(t('dev.kpm'), fmt(tel.killsPerMinute, 0)),
      stat(t('dev.gpm'), fmt(tel.goldPerMinute, 0)),
    );
  }

  // -- tabs --------------------------------------------------------------
  private renderBody(): void {
    if (!this.open) return;
    if (this.tab === 'speed') this.renderSpeed();
    else if (this.tab === 'hero') this.renderHero();
    else if (this.tab === 'loot') this.renderLoot();
    else this.renderWorld();
  }

  private group(label: string, ...children: (Node | null)[]): HTMLElement {
    return h('div', { class: 'dev-group' },
      h('div', { class: 'dev-group-title' }, label),
      ...children);
  }

  private act(label: string, run: () => void, className = ''): HTMLElement {
    return h('button', {
      class: `btn small ${className}`,
      onclick: () => {
        run();
        this.game.touch();
        this.renderBody();
      },
    }, label);
  }

  private renderSpeed(): void {
    const game = this.game;
    const tel = game.getTelemetry();

    replace(this.body,
      this.group(t('dev.speed'),
        h('div', { class: 'chips' },
          ...SPEEDS.map((speed) =>
            h('button', {
              class: `chip ${!game.paused && game.speed === speed ? 'active' : ''}`,
              onclick: () => {
                game.speed = speed;
                game.paused = false;
                this.renderBody();
              },
            }, `×${speed}`)),
        ),
        h('button', {
          class: `btn block ${game.paused ? 'primary' : ''}`,
          style: 'margin-top:9px',
          onclick: () => { game.paused = !game.paused; this.renderBody(); },
        }, game.paused ? t('dev.resume') : t('dev.pause')),
        tel.throttled
          ? h('p', { class: 'tiny warn', style: 'margin-top:8px' }, t('dev.throttled'))
          : null,
      ),

      this.group(t('dev.session'),
        h('div', { class: 'row' },
          h('span', { class: 'label' }, t('dev.playtime')),
          h('span', { class: 'value num' }, fmtDuration(game.state.playtimeMs))),
        h('div', { class: 'row' },
          h('span', { class: 'label' }, t('hero.totalKills')),
          h('span', { class: 'value num' }, fmt(game.state.progress.totalKills, 0))),
        h('div', { class: 'row' },
          h('span', { class: 'label' }, t('hero.itemsFound')),
          h('span', { class: 'value num' }, fmt(game.state.lifetime.itemsFound, 0))),
      ),
    );
  }

  private renderHero(): void {
    const game = this.game;
    const state = game.state;

    replace(this.body,
      this.group(`${t('dev.levels')} · ${state.hero.level} / ${MAX_LEVEL}`,
        h('div', { class: 'btn-row stretch' },
          this.act('+1', () => dev.addLevels(game.sim, 1)),
          this.act('+5', () => dev.addLevels(game.sim, 5)),
          this.act('+25', () => dev.addLevels(game.sim, 25)),
          this.act('+100', () => dev.addLevels(game.sim, 100)),
        ),
      ),

      this.group(t('dev.gold'),
        h('div', { class: 'btn-row stretch' },
          this.act('+1K', () => dev.addGold(state, 1_000)),
          this.act('+100K', () => dev.addGold(state, 100_000)),
          this.act('+10M', () => dev.addGold(state, 10_000_000)),
        ),
      ),

      this.group(t('dev.materials'),
        h('div', { class: 'btn-row stretch' },
          this.act(`+500 ${t('mat.dust')}`, () => dev.addMaterials(state, 500, 0)),
          this.act(`+200 ${t('mat.essence')}`, () => dev.addMaterials(state, 0, 200)),
          this.act(`+50 ${t('ui.shards')}`, () => dev.addShards(state, 50)),
        ),
        h('div', { class: 'btn-row stretch', style: 'margin-top:6px' },
          this.act(`+500 ${t('mat.gems')}`, () => dev.addGems(state, 500)),
          this.act(`+50 ${t('mat.eggs')}`, () => dev.addEggs(state, 50)),
        ),
      ),

      this.group(t('dev.forge'),
        h('div', { class: 'btn-row stretch' },
          this.act('+1', () => dev.addForgeLevels(state, 1)),
          this.act('+10', () => dev.addForgeLevels(state, 10)),
        ),
      ),

      this.group(t('dev.body'),
        h('div', { class: 'btn-row stretch' },
          this.act(t('dev.heal'), () => dev.healFull(game.sim)),
          this.act(`+5 ${t('dev.talentPoints')}`, () => { state.hero.talentPoints += 5; }),
        ),
      ),
    );
  }

  private renderLoot(): void {
    const game = this.game;
    const state = game.state;

    replace(this.body,
      this.group(t('dev.drop'),
        h('div', { class: 'chips' },
          ...RARITIES.map((rarity: Rarity) =>
            h('button', {
              class: `chip text-${rarity}`,
              onclick: () => {
                dev.spawnItems(state, 1, rarity);
                game.touch();
                toast(tKey(`rarity.${rarity}`), `var(--${rarity})`);
              },
            }, tKey(`rarity.${rarity}`))),
        ),
        h('div', { class: 'btn-row stretch', style: 'margin-top:9px' },
          this.act(`+5 ${t('dev.random')}`, () => dev.spawnItems(state, 5)),
          this.act(`+25 ${t('dev.random')}`, () => dev.spawnItems(state, 25)),
        ),
      ),

      this.group(t('dev.weapon'),
        h('div', { class: 'chips' },
          ...['sword', 'axe', 'dagger', 'spear', 'bow', 'staff'].map((base) =>
            h('button', {
              class: `chip ${this.weapon === base ? 'active' : ''}`,
              onclick: () => { this.weapon = base; this.renderBody(); },
            }, tKey(`base.${base}`))),
        ),
      ),

      this.group(t('dev.fullKit'),
        h('div', { class: 'chips' },
          ...RARITIES.map((rarity: Rarity) =>
            h('button', {
              class: `chip text-${rarity}`,
              onclick: () => {
                dev.gearUp(state, rarity, this.weapon);
                game.touch();
                this.renderBody();
              },
            }, tKey(`rarity.${rarity}`))),
        ),
      ),

      this.group(`${t('dev.bag')} · ${state.inventory.length}`,
        this.act(t('dev.clearBag'), () => {
          const count = dev.clearBag(state);
          toast(`${t('dev.clearBag')} · ${count}`);
        }, 'danger block'),
      ),
    );
  }

  private renderWorld(): void {
    const game = this.game;
    const progress = game.state.progress;
    const zone = ZONES.find((z) => z.id === progress.zone);

    replace(this.body,
      this.group(t('dev.zone'),
        h('div', { class: 'chips' },
          ...ZONES.map((z) =>
            h('button', {
              class: `chip ${progress.zone === z.id ? 'active' : ''}`,
              onclick: () => {
                dev.jumpToZone(game.sim, z.id);
                game.touch();
                this.renderBody();
              },
            }, tKey(z.label))),
        ),
      ),

      this.group(`${t('dev.stage')} · ${progress.stage} / ${zone?.stages ?? 1}`,
        h('div', { class: 'btn-row stretch' },
          this.act('-1', () => dev.jumpToZone(game.sim, progress.zone, progress.stage - 1)),
          this.act('+1', () => dev.jumpToZone(game.sim, progress.zone, progress.stage + 1)),
          this.act('+10', () => dev.jumpToZone(game.sim, progress.zone, progress.stage + 10)),
          this.act(t('dev.lastStage'),
            () => dev.jumpToZone(game.sim, progress.zone, zone?.stages ?? 1)),
        ),
      ),

      this.group(t('dev.encounter'),
        h('div', { class: 'btn-row stretch' },
          this.act(t('dev.clearPack'), () => dev.clearPack(game.sim)),
          this.act(t('dev.finishQuests'), () => dev.finishQuests(game.state)),
        ),
      ),

      this.group(t('dev.systems'),
        h('div', { class: 'btn-row stretch' },
          this.act(t('dev.refillKeys'), () => dev.refillKeys(game.state)),
          this.act(t('dev.finishResearch'), () => dev.finishResearch(game.state)),
        ),
        h('div', { class: 'btn-row stretch', style: 'margin-top:6px' },
          this.act(`${t('dev.research')} +1`, () => dev.addResearch(game.state, 1)),
          this.act(`${t('dev.hatch')} ×10`, () => dev.hatch(game.sim, 10)),
        ),
      ),
    );
  }
}

/**
 * Creates the panel and attaches the drawer to the document.
 *
 * The launcher is handed back rather than placed: the shell puts it in the top
 * bar, which is the one strip of the screen that has no game controls on it.
 */
export function mountDevPanel(game: Game): DevPanel {
  const panel = new DevPanel(game);
  document.body.appendChild(panel.el);
  panel.setEnabled(game.state.settings.devMode);
  return panel;
}
