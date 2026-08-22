/**
 * The application shell.
 *
 * Owns the top bar, the tab bar and which screen is visible. Screens are built
 * once and kept alive: rebuilding the battle screen on every tab switch would
 * throw away its canvas and its animation state, and the others are cheap
 * enough to keep around.
 */

import { fmt, fmtDuration } from '../core/format';
import { xpToNext } from '../game/character';
import type { Game } from '../game/game';
import type { OfflineReport } from '../game/offline';
import { OFFLINE_CAP_MS } from '../game/offline';
import { type TranslationKey, t, tKey } from '../i18n';
import { bar, h, pixelImg, replace } from './dom';
import { iconUrl, itemRow, openModal } from './components';
import { claimableCount } from '../game/quests';
import type { StoryBeat } from '../data/story';
import { DevPanel, mountDevPanel } from './devPanel';
import { BattleScreen } from './screens/battle';
import { CharacterScreen } from './screens/character';
import { InventoryScreen } from './screens/inventory';
import { TownScreen } from './screens/town';
import { TalentsScreen } from './screens/talents';
import { SettingsScreen } from './screens/settings';

interface ScreenLike {
  el: HTMLElement;
  onShow?(): void;
  onHide?(): void;
  update?(): void;
}

type TabId = 'battle' | 'character' | 'inventory' | 'town' | 'talents' | 'settings';

const TABS: { id: TabId; label: TranslationKey; icon: string }[] = [
  { id: 'battle', label: 'nav.battle', icon: 'sword' },
  { id: 'character', label: 'nav.character', icon: 'chest' },
  { id: 'inventory', label: 'nav.inventory', icon: 'lootbox' },
  { id: 'town', label: 'nav.town', icon: 'gold' },
  { id: 'talents', label: 'nav.talents', icon: 'staff' },
  { id: 'settings', label: 'nav.settings', icon: 'scroll' },
];

export class App {
  readonly el: HTMLElement;
  private game: Game;
  private screens: Record<TabId, ScreenLike>;
  private current: TabId = 'battle';

  private topbar: HTMLElement;
  private tabbar: HTMLElement;
  private dev: DevPanel;

  constructor(game: Game, onRestart: () => void) {
    this.game = game;

    this.screens = {
      battle: new BattleScreen(game),
      character: new CharacterScreen(game),
      inventory: new InventoryScreen(game),
      town: new TownScreen(game),
      talents: new TalentsScreen(game),
      settings: new SettingsScreen(game, onRestart),
    };

    this.topbar = h('div', { class: 'topbar' });
    this.tabbar = h('nav', { class: 'tabbar' });

    const screens = h('div', { class: 'screens' },
      ...Object.values(this.screens).map((s) => s.el));

    this.el = h('div', { class: 'app' },
      this.tabbar,
      h('div', { class: 'main', style: 'display:flex;flex-direction:column;flex:1 1 auto;min-height:0' },
        this.topbar,
        screens,
      ),
    );

    // Before the first `renderTop`, which puts the panel's launcher in the bar.
    // The drawer itself lives on `document.body`, not inside the shell: it
    // covers the whole game, and nesting it in the screen stack would clip it.
    this.dev = mountDevPanel(game);

    this.buildTabs();
    this.renderTop();

    game.emitter.on('changed', () => {
      this.renderTop();
      this.renderBadges();
      this.dev.setEnabled(game.state.settings.devMode);
    });
    // The top bar shows gold and XP, which move constantly; refreshing it on
    // every tick batch is cheap because it is only a handful of text nodes.
    game.emitter.on('tick', () => { this.renderTop(); this.renderBadges(); });
  }

  private buildTabs(): void {
    replace(this.tabbar, ...TABS.map((tab) =>
      h('button', {
        class: 'tab',
        'data-tab': tab.id,
        onclick: () => this.select(tab.id),
      },
        pixelImg(iconUrl(tab.icon), ''),
        h('span', {}, t(tab.label)),
      )));
  }

  select(id: TabId): void {
    if (this.screens[this.current] && this.current !== id) {
      this.screens[this.current].el.classList.remove('active');
      this.screens[this.current].onHide?.();
    }
    this.current = id;
    const screen = this.screens[id];
    screen.el.classList.add('active');
    screen.onShow?.();

    for (const tab of this.tabbar.querySelectorAll<HTMLElement>('.tab')) {
      tab.classList.toggle('active', tab.dataset.tab === id);
    }
    this.renderTop();
    this.renderBadges();
  }

  /**
   * Jumps to the screen where a resource comes from.
   *
   * Wired to the currency chips in the top bar: tapping the egg count is how a
   * player finds the hatchery, rather than by opening tabs until they see one.
   * That shortcut is most of the difference between a game you can read and a
   * game you have to learn.
   */
  goto(target: 'shop' | 'smithy' | 'dungeons' | 'pets'): void {
    if (target === 'pets') {
      this.select('talents');
      (this.screens.talents as TalentsScreen).showTrack('pets');
      return;
    }
    this.select('town');
    (this.screens.town as TownScreen).showPanel(target);
  }

  /** Re-applies every visible string after a language change. */
  refreshLanguage(): void {
    this.buildTabs();
    this.dev.refreshLanguage();
    for (const screen of Object.values(this.screens)) screen.update?.();
    this.select(this.current);
  }

  /**
   * A count on the town tab when contracts are ready to hand in.
   *
   * The reward is the only thing in the game that waits on the player rather
   * than accruing on its own, so it needs a nudge from outside the screen.
   */
  private renderBadges(): void {
    const ready = claimableCount(this.game.state);
    const tab = this.tabbar.querySelector<HTMLElement>('.tab[data-tab="town"]');
    if (!tab) return;
    let badge = tab.querySelector<HTMLElement>('.badge');
    if (ready <= 0) {
      badge?.remove();
      return;
    }
    if (!badge) {
      badge = h('span', { class: 'badge' });
      tab.appendChild(badge);
    }
    badge.textContent = String(ready);
  }

  private renderTop(): void {
    const state = this.game.state;
    const hero = state.hero;
    const need = xpToNext(hero.level);

    replace(this.topbar,
      h('div', { class: 'hero-chip' },
        h('div', { class: 'hero-level' }, String(hero.level)),
        h('div', { class: 'hero-meta' },
          h('div', { class: 'hero-name' }, hero.name),
          h('div', { class: 'hero-xp' },
            bar(Number.isFinite(need) ? hero.xp / need : 1, 'xp')),
        ),
      ),
      h('div', { class: 'spacer' }),
      h('div', { class: 'wallet' },
      h('button', {
        class: 'currency gems', title: tKey('mat.gems'),
        onclick: () => this.goto('dungeons'),
      }, pixelImg(iconUrl('ring'), ''), fmt(state.gems, 0), h('span', { class: 'plus' }, '+')),
      h('button', {
        class: 'currency eggs', title: tKey('mat.eggs'),
        onclick: () => this.goto('pets'),
      }, pixelImg(iconUrl('lootbox'), ''), fmt(state.eggs, 0), h('span', { class: 'plus' }, '+')),
      state.materials.dust > 0
        ? h('div', { class: 'currency dust', title: tKey('mat.dust') },
            pixelImg(iconUrl('mace'), ''), fmt(state.materials.dust, 0))
        : null,
      state.materials.essence > 0
        ? h('div', { class: 'currency essence', title: tKey('mat.essence') },
            pixelImg(iconUrl('shard'), ''), fmt(state.materials.essence, 0))
        : null,
      h('button', {
        class: 'currency gold', title: tKey('town.shop'),
        onclick: () => this.goto('shop'),
      }, pixelImg(iconUrl('gold'), ''), fmt(state.gold, 0), h('span', { class: 'plus' }, '+')),
      this.dev.launcher,
      ),
    );
  }
}

// --------------------------------------------------------------------------
// offline summary
// --------------------------------------------------------------------------
export function showOfflineReport(report: OfflineReport): void {
  const rows: HTMLElement[] = [
    h('div', { class: 'row' },
      h('span', { class: 'label' }, t('offline.kills')),
      h('span', { class: 'value num' }, fmt(report.kills, 0))),
    h('div', { class: 'row' },
      h('span', { class: 'label' }, t('offline.gold')),
      h('span', { class: 'value num' }, fmt(report.gold, 0))),
    h('div', { class: 'row' },
      h('span', { class: 'label' }, t('offline.xp')),
      h('span', { class: 'value num' }, fmt(report.xp, 0))),
  ];
  if (report.levelsGained > 0) {
    rows.push(h('div', { class: 'row' },
      h('span', { class: 'label' }, t('offline.levels')),
      h('span', { class: 'value num' }, `+${report.levelsGained}`)));
  }
  if (report.items.length) {
    rows.push(h('div', { class: 'row' },
      h('span', { class: 'label' }, t('offline.items')),
      h('span', { class: 'value num' }, fmt(report.items.length, 0))));
  }

  const close = openModal({
    title: t('offline.title'),
    dismissable: false,
    body: [
      h('p', { class: 'dim small' }, t('offline.duration', { time: fmtDuration(report.elapsedMs) })),
      report.cappedOut
        ? h('p', { class: 'tiny faint' },
            t('offline.capped', { hours: Math.round(OFFLINE_CAP_MS / 3600000) }))
        : h('span', {}),
      h('div', { class: 'panel tight' }, ...rows),
      report.bestItem
        ? h('div', {},
            h('div', { class: 'panel-title' }, t('hero.bestItem')),
            itemRow(report.bestItem, null))
        : h('span', {}),
      h('p', { class: 'tiny faint' }, t('offline.estimate')),
    ],
    actions: [h('button', { class: 'btn primary', onclick: () => close() }, t('offline.claim'))],
  });
}

/**
 * Story beats waiting to be read.
 *
 * Two can come due at once - the prologue and the first chapter both fire on a
 * new game - and a modal simply replaces whatever is open, so without a queue
 * the second card silently eats the first.
 */
const beatQueue: { beat: StoryBeat; onClose?: () => void }[] = [];
let beatOpen = false;

export function queueStoryBeat(beat: StoryBeat, onClose?: () => void): void {
  beatQueue.push({ beat, onClose });
  if (!beatOpen) drainBeats();
}

function drainBeats(): void {
  const next = beatQueue.shift();
  if (!next) {
    beatOpen = false;
    return;
  }
  beatOpen = true;
  showStoryBeat(next.beat, () => {
    next.onClose?.();
    drainBeats();
  });
}

/**
 * A chapter card.
 *
 * Not dismissable by clicking away: it is the only place the game explains why
 * any of this is happening, and it plays at most ten times in a whole run.
 */
export function showStoryBeat(beat: StoryBeat, onClose?: () => void): void {
  const label = beat.chapter === 0
    ? t('story.prologue.label')
    : t('story.chapter', { n: beat.chapter });

  const close = openModal({
    title: tKey(beat.title),
    dismissable: false,
    body: [
      h('div', { class: 'story-chapter' }, label),
      ...tKey(beat.body).split('\n\n').map((para) => h('p', { class: 'story-body' }, para)),
      h('div', { class: 'story-objective' },
        h('span', { class: 'tiny faint' }, t('story.objective')),
        h('span', {}, tKey(beat.objective)),
      ),
    ],
    actions: [
      h('button', {
        class: 'btn primary',
        onclick: () => { close(); onClose?.(); },
      }, beat.chapter === 0 ? t('story.begin') : t('story.continue')),
    ],
  });
}

/** Resolves the localized zone name for a toast or heading. */
export function zoneName(id: string): string {
  return tKey(`zone.${id}`);
}
