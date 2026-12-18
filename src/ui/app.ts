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
import { h, pixelImg, replace } from './dom';
import { iconUrl, itemRow, openModal } from './components';
import { claimableCount } from '../game/quests';
import { INVENTORY_CAP } from '../game/state';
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

/**
 * The thumb bar.
 *
 * Five, not six. A bottom bar is for a handful of core destinations, and
 * settings is not one of them - it is opened a few times in a whole run, and
 * every entry in this bar makes the other five narrower and easier to miss.
 * It lives in the top bar instead, out of the thumb's way and still one tap
 * from anywhere.
 */
const TABS: { id: TabId; label: TranslationKey; icon: string }[] = [
  { id: 'battle', label: 'nav.battle', icon: 'sword' },
  { id: 'character', label: 'nav.character', icon: 'chest' },
  { id: 'inventory', label: 'nav.inventory', icon: 'lootbox' },
  { id: 'town', label: 'nav.town', icon: 'gold' },
  { id: 'talents', label: 'nav.talents', icon: 'staff' },
];

export class App {
  readonly el: HTMLElement;
  private game: Game;
  private screens: Record<TabId, ScreenLike>;
  private current: TabId = 'battle';

  private topbar: HTMLElement;
  /** Live nodes in the top bar, written in place rather than rebuilt. */
  private topValues: Record<string, HTMLElement> = {};
  private topLevel!: HTMLElement;
  private topXp!: HTMLElement;
  private topDust!: HTMLElement;
  private topEssence!: HTMLElement;
  private topGems!: HTMLElement;
  private topEggs!: HTMLElement;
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
    this.buildTop();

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
    // The bar's titles and labels are baked in at build time, so a language
    // change is the one thing that does have to rebuild it.
    this.buildTop();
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
  /**
   * A dot on a tab with something waiting behind it.
   *
   * This is what lets the home screen stay empty. Anything taken off it is
   * only hidden if nothing says it is there - a badge says it, in the one
   * place the player is already looking, and costs no space until it has
   * something to report.
   */
  private renderBadges(): void {
    const state = this.game.state;
    const counts: Partial<Record<TabId, number>> = {
      town: claimableCount(state) + Object.values(state.dungeons.keys)
        .reduce((n, k) => n + (k > 0 ? 1 : 0), 0),
      talents: state.hero.talentPoints,
      inventory: state.inventory.length >= INVENTORY_CAP ? 1 : 0,
    };
    for (const tab of this.tabbar.querySelectorAll<HTMLElement>('.tab')) {
      const want = counts[tab.dataset.tab as TabId] ?? 0;
      let badge = tab.querySelector<HTMLElement>('.badge');
      if (want <= 0) { badge?.remove(); continue; }
      if (!badge) { badge = h('span', { class: 'badge' }); tab.appendChild(badge); }
      badge.textContent = String(want);
    }
  }

  /**
   * Builds the top bar once.
   *
   * It used to be rebuilt by `replace` on every tick batch, which destroyed
   * and recreated thirty buttons a second - a single currency chip had
   * thirty-one distinct identities over three seconds. Press one on a phone
   * and the node under the finger is gone before the finger lifts, so the
   * browser fires the click on the surviving ancestor instead of the button
   * and nothing happens. That is what "I have to press it a hundred times"
   * was: not the press, the button evaporating mid-press.
   */
  private buildTop(): void {
    const chip = (kind: string, icon: string, title: string, go: () => void) => {
      const value = h('span', { class: 'amount' });
      const el = h('button', { class: `currency ${kind}`, type: 'button', title, onclick: go },
        pixelImg(iconUrl(icon), ''), value);
      this.topValues[kind] = value;
      return el;
    };
    const plain = (kind: string, icon: string, title: string) => {
      const value = h('span', { class: 'amount' });
      const el = h('div', { class: `currency ${kind}`, title }, pixelImg(iconUrl(icon), ''), value);
      this.topValues[kind] = value;
      return el;
    };

    this.topLevel = h('div', { class: 'hero-level' });
    this.topXp = h('div', { class: 'top-xp' });
    this.topDust = plain('dust', 'mace', tKey('mat.dust'));
    this.topEssence = plain('essence', 'shard', tKey('mat.essence'));

    replace(this.topbar,
      h('button', {
        class: 'top-settings', type: 'button', 'aria-label': t('nav.settings'),
        onclick: () => this.select('settings'),
      }, pixelImg(iconUrl('scroll'), '')),
      this.topLevel,
      h('div', { class: 'spacer' }),
      h('div', { class: 'wallet' },
        this.topGems = chip('gems', 'ring', tKey('mat.gems'), () => this.goto('dungeons')),
        this.topEggs = chip('eggs', 'lootbox', tKey('mat.eggs'), () => this.goto('pets')),
        this.topDust,
        this.topEssence,
        chip('gold', 'gold', tKey('town.shop'), () => this.goto('shop')),
        this.dev.launcher,
      ),
      // Progress, not a widget: the level badge says where the player is and
      // a hairline along the bar's own edge says how far through. As a 96px
      // pill with a label it pushed the wallet onto a second row, and two
      // rows of dark chrome is a quarter of a phone on every screen.
      this.topXp,
    );
    this.renderTop();
  }

  /** Writes the numbers into the bar built above. Nothing is replaced. */
  private renderTop(): void {
    const state = this.game.state;
    const hero = state.hero;
    const need = xpToNext(hero.level);
    const set = (el: HTMLElement | undefined, text: string) => {
      if (el && el.textContent !== text) el.textContent = text;
    };

    set(this.topLevel, String(hero.level));
    const frac = Number.isFinite(need) ? Math.max(0, Math.min(1, hero.xp / need)) : 1;
    this.topXp.style.width = `${(frac * 100).toFixed(2)}%`;
    set(this.topValues.gems, fmt(state.gems, 0));
    set(this.topValues.eggs, fmt(state.eggs, 0));
    set(this.topValues.gold, fmt(state.gold, 0));
    set(this.topValues.dust, fmt(state.materials.dust, 0));
    set(this.topValues.essence, fmt(state.materials.essence, 0));
    // A currency chip costs no space until it has something to report. The
    // materials already worked this way; gems and eggs did not, so a new save
    // carried two pills reading zero that linked to screens it could not use
    // yet. Gold always shows - it is the shortcut to the shop, and it moves
    // from the first kill.
    this.topDust.style.display = state.materials.dust > 0 ? '' : 'none';
    this.topEssence.style.display = state.materials.essence > 0 ? '' : 'none';
    this.topGems.style.display = state.gems > 0 ? '' : 'none';
    this.topEggs.style.display = state.eggs > 0 ? '' : 'none';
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
 *
 * The queue is also where time acceleration is survived. At a thousand times
 * speed the hero crosses a zone every few seconds, and every crossing is due a
 * card: the screen ends up permanently behind a chapter the player left ten
 * zones ago, with nine more stacked behind it and no way out. Two rules stop
 * that. A card is dropped if the player is no longer standing where it is
 * about - a chapter card is news about *here*, and once you have left it is not
 * news. And the queue is capped, so the backlog can never grow faster than it
 * is read.
 */
const BEAT_QUEUE_CAP = 3;

/**
 * How long chapter cards stay suppressed after one closes itself.
 *
 * The signal is *which way the last card closed*. Dismissed by hand means
 * somebody is reading, and the next chapter should follow straight away - the
 * prologue and the first chapter are a designed pair and must not be
 * throttled apart. Closed by itself means the player walked out of the zone
 * while it was still up, which only happens when they are moving faster than
 * anyone reads; then the next cards are an interruption rather than a story,
 * and they are dropped. The beat is marked seen either way, so nothing is
 * lost but the interruption.
 */
const BEAT_QUIET_MS = 20_000;
let lastAutoCloseAt = -Infinity;

interface QueuedBeat {
  beat: StoryBeat;
  onClose?: () => void;
  /** False once the card is about somewhere the player has already left. */
  relevant?: () => boolean;
}

const beatQueue: QueuedBeat[] = [];
let beatOpen = false;

export function queueStoryBeat(beat: StoryBeat, onClose?: () => void,
                               relevant?: () => boolean): void {
  beatQueue.push({ beat, onClose, relevant });
  // Keep the newest: at speed the last card is the one about where the player
  // actually is, and the ones before it are already history.
  while (beatQueue.length > BEAT_QUEUE_CAP) {
    const dropped = beatQueue.shift();
    dropped?.onClose?.();
  }
  if (!beatOpen) drainBeats();
}

function drainBeats(): void {
  const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
  let next = beatQueue.shift();
  // A zone chapter is dropped when the player has walked on, and when they are
  // arriving faster than anybody reads. The prologue and the ending carry no
  // predicate and are never dropped for either reason.
  while (next && next.relevant
         && (!next.relevant() || now - lastAutoCloseAt < BEAT_QUIET_MS)) {
    next.onClose?.();
    next = beatQueue.shift();
  }
  if (!next) {
    beatOpen = false;
    return;
  }
  beatOpen = true;
  const entry = next;
  let watch: ReturnType<typeof setInterval> | null = null;
  const close = showStoryBeat(entry.beat, () => {
    if (watch !== null) { clearInterval(watch); watch = null; }
    entry.onClose?.();
    drainBeats();
  });

  // A card already on screen has to keep answering the same question the queue
  // asks: is the player still here? Checking only on the way out of the queue
  // left the very first chapter sitting over the screen for as long as the
  // speed control was up, while the hero crossed ten more zones behind it.
  if (entry.relevant) {
    watch = setInterval(() => {
      if (entry.relevant?.()) return;
      lastAutoCloseAt = typeof performance !== 'undefined' ? performance.now() : Date.now();
      close();
    }, 400);
  }
}

/**
 * A chapter card.
 *
 * Dismissable every way a card can be: the action, the close cross, and a tap
 * anywhere outside it. Holding the scrim inert to protect the writing was the
 * wrong trade - on a phone, tapping the dark area is the first thing a thumb
 * does, and a card that ignores it reads as a frozen screen rather than as a
 * story worth reading.
 */
export function showStoryBeat(beat: StoryBeat, onClose?: () => void): () => void {
  const label = beat.chapter === 0
    ? t('story.prologue.label')
    : t('story.chapter', { n: beat.chapter });

  const close = openModal({
    title: tKey(beat.title),
    body: [
      h('div', { class: 'story-chapter' }, label),
      ...tKey(beat.body).split('\n\n').map((para) => h('p', { class: 'story-body' }, para)),
      h('div', { class: 'story-objective' },
        h('span', { class: 'tiny faint' }, t('story.objective')),
        h('span', {}, tKey(beat.objective)),
      ),
    ],
    onClose,
    actions: [
      h('button', {
        class: 'btn primary',
        onclick: () => close(),
      }, beat.chapter === 0 ? t('story.begin') : t('story.continue')),
    ],
  });
  return close;
}

/** Resolves the localized zone name for a toast or heading. */
export function zoneName(id: string): string {
  return tKey(`zone.${id}`);
}
