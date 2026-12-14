/**
 * The battle screen.
 *
 * The canvas stage runs on its own animation frame; the DOM overlay around it
 * only redraws when a value it shows actually changes. Health bars during a
 * fast fight would otherwise mean rebuilding the whole overlay sixty times a
 * second for text that mostly reads the same.
 */

import { clamp, fmt, fmtClock } from '../../core/format';
import {
  ENDLESS_FIRST, ZONES, type ZoneDef, endlessId, zoneArt, zoneById, zoneIndex,
} from '../../data/zones';
import { TALENT_BY_ID, talentCooldown } from '../../data/skills';
import { heroTierFor, heroWeaponArt } from '../../game/character';
import type { CombatEvent } from '../../game/combat';
import type { Game } from '../../game/game';
import { BattleStage } from '../../render/battleStage';
import { preloadZone } from '../../render/assets';
import { enemiesOfZone, bossOfZone } from '../../data/enemies';
import { t, tKey } from '../../i18n';
import { bar, h, pixelImg, replace } from '../dom';
import { gearStrip, hudStrip } from './home';
import { itemName } from '../../game/naming';
import { CHEST_CAP, CHEST_MS, chestEta, chestProgress, chestsWaiting } from '../../game/chests';
import { iconUrl, itemCell, openModal, toast, zoneTitle } from '../components';

export class BattleScreen {
  readonly el: HTMLElement;
  private game: Game;
  private stage: BattleStage;
  private canvas: HTMLCanvasElement;

  private zoneName: HTMLElement;
  private zoneStage: HTMLElement;
  private stageTrack: HTMLElement;
  private enemyPlate: HTMLElement;
  private heroPlate: HTMLElement;
  private killTrack: HTMLElement;
  private cooldownRow: HTMLElement;
  private buffRow: HTMLElement;
  private deathVeil: HTMLElement;
  private modeBtn: HTMLButtonElement;

  private homeBody: HTMLElement;
  private chestStripEl: HTMLElement | null = null;
  private chestLine = h('div', { class: 'chest-line' });
  private chestFill = h('div', { class: 'chest-fill' });
  private chestCount = h('div', { class: 'chest-count' });
  /** What the strip currently shows, so a frame that changes nothing writes nothing. */
  private chestSig = { line: '', width: '', count: '' };
  private raf = 0;
  private lastTime = 0;
  /** Signature of everything the overlay shows, so redraws stay rare. */
  private overlaySig = '';

  constructor(game: Game) {
    this.game = game;
    this.canvas = h('canvas', {
      id: 'stage',
      onclick: (ev: MouseEvent) => this.tapStage(ev),
    });

    this.zoneName = h('div', { class: 'zone-name' });
    this.zoneStage = h('div', { class: 'zone-stage' });
    this.stageTrack = h('div', { class: 'stage-track' });
    this.enemyPlate = h('div', { class: 'enemy-plate' });
    this.heroPlate = h('div', { class: 'hero-plate' });
    this.killTrack = h('div', { class: 'kill-track' });
    this.cooldownRow = h('div', { class: 'cooldowns' });
    this.buffRow = h('div', { class: 'buffs' });
    this.deathVeil = h('div', { class: 'death-veil', style: 'display:none' });

    this.modeBtn = h('button', {
      class: 'btn',
      onclick: () => {
        const p = this.game.state.progress;
        p.farming = !p.farming;
        this.game.touch();
        this.renderOverlay(true);
      },
    });

    this.homeBody = h('div', { class: 'home-body' });

    // One scrolling column: the fight, then the gear, then the forge. The
    // reference this is measured against never makes the player leave the
    // home screen to touch the two things they touch every minute, and that
    // turns out to be most of what "I can find everything" means.
    this.el = h('div', { class: 'screen' },
      h('div', { class: 'home' },
      h('div', { class: 'stage-wrap' },
        this.canvas,
        h('div', { class: 'stage-overlay' },
          h('div', { class: 'zone-head' },
            // The banner is centred over the stage rather than tucked into a
            // corner: where you are and how far through it you are is the one
            // thing an idle player checks on a glance from across the room.
            h('div', { class: 'zone-banner' },
              this.zoneName, this.zoneStage, this.stageTrack, this.buffRow),
            this.enemyPlate,
          ),
          h('div', { class: 'stage-foot' },
            h('div', {}, this.heroPlate, this.killTrack),
          ),
        ),
        this.deathVeil,
      ),
      // The abilities are a bar under the stage, not an overlay on it. Seven
      // labelled 52px slots is a third of a phone's stage height, and laid
      // over the scene they stood exactly where the hero does.
      this.cooldownRow,
      h('div', { class: 'battle-controls' },
        this.modeBtn,
        h('button', { class: 'btn', onclick: () => this.openTravel() },
          pixelImg(iconUrl('scroll'), ''), t('battle.travel')),
      ),
      this.homeBody,
      ),
    );

    this.stage = new BattleStage(this.canvas);
    this.applyOptions();

    game.emitter.on('tick', ({ events }) => this.onTick(events));
    game.emitter.on('changed', () => {
      this.applyOptions();
      this.renderOverlay(true);
      if (this.el.classList.contains('active')) this.renderHome();
    });

    window.addEventListener('resize', () => this.stage.resize());
  }

  /**
   * A tap on the scene.
   *
   * The only thing on the stage that answers a click. Everything else there
   * is the fight, which the player does not drive - so a click that hits a
   * cache opens it, and a click anywhere else is correctly ignored.
   */
  private tapStage(ev: MouseEvent): void {
    const rect = this.canvas.getBoundingClientRect();
    const x = (ev.clientX - rect.left) * (this.canvas.width / rect.width) / this.stage.pixelScale;
    const y = (ev.clientY - rect.top) * (this.canvas.height / rect.height) / this.stage.pixelScale;
    if (!this.stage.hitChest(x, y)) return;
    this.claimChest();
  }

  /** Opens a waiting cache and shows what was in it. */
  private claimChest(): void {
    const reward = this.game.openChest();
    if (!reward) return;
    this.game.touch();
    toast(`+${fmt(reward.gold, 0)}`, 'var(--gold)');
    if (reward.item) {
      const close = openModal({
        title: t('chest.opened'),
        body: [
          h('div', { class: 'panel tight' },
            h('div', { class: 'row' },
              h('span', { class: 'label' }, t('offline.gold')),
              h('span', { class: 'value num' }, `+${fmt(reward.gold, 0)}`)),
            h('div', { class: 'row' },
              h('span', { class: 'label' }, t('ui.shards')),
              h('span', { class: 'value num' }, `+${fmt(reward.shards, 0)}`)),
          ),
          h('div', { class: 'chest-prize' },
            itemCell(reward.item),
            h('div', {},
              h('div', { class: `name text-${reward.item.rarity}` }, itemName(reward.item)),
              h('div', { class: 'tiny faint' }, tKey(`rarity.${reward.item.rarity}`)))),
        ],
        actions: [h('button', { class: 'btn primary', onclick: () => close() }, t('ui.confirm'))],
      });
    }
  }

  private applyOptions(): void {
    this.stage.options = {
      reducedMotion: this.game.state.settings.reducedMotion,
      powerSaver: this.game.state.settings.powerSaver,
      showDamageNumbers: this.game.state.settings.showDamageNumbers,
      showRewardText: this.game.state.settings.showRewardText,
    };
  }

  /** The panels under the stage: gear, then the forge. */
  private renderHome(): void {
    // The cache, the numbers, and the gear. Nothing else.
    //
    // The skill strip listed the same abilities as the bar above the stage,
    // and the forge panel duplicated a screen one tap away in town - two
    // whole panels of scrolling that told the player nothing new. What is
    // left is what a player touches every minute, and a badge on the tab
    // says when there is something waiting behind the rest.
    replace(this.homeBody,
      this.chestStrip(),
      hudStrip(this.game),
      gearStrip(this.game, () => this.renderHome()));
  }

  /**
   * The cache readout under the stage.
   *
   * The chest on the scene is the reward; this is the promise of the next
   * one. An idle game needs a visible thing filling up, or the minutes
   * between rewards read as nothing happening.
   */
  private chestStrip(): HTMLElement {
    // A real button, not a div with a handler: iOS does not reliably deliver
    // a tap to a non-interactive element, and this is one of the two things
    // on the home screen a player taps on purpose.
    const strip = h('button', {
      class: 'chest-strip',
      type: 'button',
      title: t('chest.hint', { mins: Math.round(CHEST_MS / 60000), cap: CHEST_CAP }),
      onclick: () => {
        // Silence is the wrong answer to a tap. If none is ready, say when one
        // will be rather than looking broken.
        if (chestsWaiting(this.game.state) > 0) this.claimChest();
        else toast(t('chest.next', { time: fmtClock(chestEta(this.game.state)) }), 'var(--gold)');
      },
    },
      h('div', { class: 'chest-icon' }, pixelImg(iconUrl('lootbox'), '')),
      h('div', { class: 'chest-body' }, this.chestLine, h('div', { class: 'chest-bar' }, this.chestFill)),
      this.chestCount,
    );
    this.chestStripEl = strip;
    this.refreshChest();
    return strip;
  }

  /**
   * The cache readout, refreshed from the save's clock.
   *
   * Called from the frame loop rather than rebuilt on a state change: the
   * countdown has to count, and a panel that only redraws when something else
   * happens shows a number frozen at whatever it was when the player last
   * equipped a sword.
   */
  private refreshChest(): void {
    if (!this.chestStripEl) return;
    const state = this.game.state;
    const waiting = chestsWaiting(state);
    const line = waiting > 0
      ? t('chest.waiting', { n: waiting })
      : t('chest.next', { time: fmtClock(chestEta(state)) });
    const width = `${waiting > 0 ? 100 : Math.round(chestProgress(state) * 100)}%`;
    const count = `${waiting} / ${CHEST_CAP}`;
    // Only on change. Writing these three every frame replaced their text
    // nodes sixty times a second and forced a style recalculation with them,
    // for a countdown that ticks once a second.
    if (line === this.chestSig.line && width === this.chestSig.width
        && count === this.chestSig.count) return;
    this.chestSig = { line, width, count };
    this.chestStripEl.classList.toggle('ready', waiting > 0);
    this.chestLine.textContent = line;
    this.chestFill.style.width = width;
    this.chestCount.textContent = count;
  }

  onShow(): void {
    this.stage.resize();
    this.renderOverlay(true);
    this.renderHome();
    void this.preload();
    this.startLoop();
  }

  /**
   * The stage's animation frame.
   *
   * Capped rather than free-running. The simulation does not live here - it
   * ticks on its own clock and catches up offline - so the only thing frames
   * buy is smoothness, and sixty of them a second on a phone is a measurable
   * amount of battery for a game people leave open for hours. Power saver
   * halves it, and the frame is skipped entirely while the page is hidden,
   * where it buys nothing at all.
   */
  private startLoop(): void {
    if (this.raf) return;
    this.lastTime = performance.now();
    let nextFrame = 0;
    const loop = (time: number) => {
      this.raf = requestAnimationFrame(loop);
      if (document.hidden) { this.lastTime = time; return; }
      const budget = 1000 / this.frameCap();
      // A small tolerance, or a 60Hz display misses every other frame at a
      // 30fps cap and delivers 20.
      if (time < nextFrame - 2) return;
      nextFrame = time + budget;
      const dt = Math.min((time - this.lastTime) / 1000, 0.1);
      this.lastTime = time;
      this.draw(dt);
    };
    this.raf = requestAnimationFrame(loop);
  }

  private frameCap(): number {
    const s = this.game.state.settings;
    if (s.powerSaver) return 30;
    return s.reducedMotion ? 30 : 60;
  }

  onHide(): void {
    if (this.raf) cancelAnimationFrame(this.raf);
    this.raf = 0;
  }

  private async preload(): Promise<void> {
    const art = zoneArt(this.game.state.progress.zone);
    const ids = [...enemiesOfZone(art).map((e) => e.id), bossOfZone(art).id];
    await preloadZone(art, ids);
  }

  private onTick(events: CombatEvent[]): void {
    const snapshot = this.game.sim.snapshot();
    this.stage.push(events, snapshot, heroWeaponArt(this.game.state));

    for (const event of events) {
      switch (event.t) {
        case 'levelUp':
          toast(`${t('hero.level')} ${event.level}`, 'var(--gold)');
          break;
        case 'loot':
          if (!event.autoSold && ['epic', 'legendary', 'mythic'].includes(event.item.rarity)) {
            toast(tKey(`rarity.${event.item.rarity}`), `var(--${event.item.rarity})`);
          }
          break;
        case 'zoneUnlocked':
          toast(zoneTitle(event.zone), 'var(--arcane)');
          break;
        case 'travel':
          void this.preload();
          break;
        case 'zoneCleared':
          toast(event.runComplete
            ? t('battle.runComplete')
            : t('battle.zoneCleared', { zone: zoneTitle(event.zone) }), 'var(--gold)');
          break;
        default:
          break;
      }
    }
    this.renderOverlay(false);
  }

  private draw(dt: number): void {
    const state = this.game.state;
    // Recounted every frame rather than pushed on a change: how many are
    // waiting is derived from the save's clock, which advances on the tick.
    this.stage.chests = chestsWaiting(state);
    this.stage.render(dt, state.progress.zone, heroTierFor(state), heroWeaponArt(state));
    this.renderLiveBars();
    this.refreshChest();
  }

  /** Health bars move every frame; they are updated by width, not rebuilt. */
  private renderLiveBars(): void {
    const snap = this.game.sim.snapshot();

    const heroFill = this.heroPlate.querySelector<HTMLElement>('.hero-hp .bar-fill');
    if (heroFill) heroFill.style.width = `${clamp(snap.heroHp / snap.heroMaxHp, 0, 1) * 100}%`;
    const heroLabel = this.heroPlate.querySelector<HTMLElement>('.hero-hp .bar-label');
    if (heroLabel) heroLabel.textContent = `${fmt(Math.max(0, snap.heroHp))} / ${fmt(snap.heroMaxHp)}`;

    // One bar per pack member; the focused one carries the numbers.
    const bars = this.enemyPlate.querySelectorAll<HTMLElement>('[data-pack]');
    for (const el of bars) {
      const index = Number(el.dataset.pack);
      const enemy = snap.enemies[index];
      const fill = el.querySelector<HTMLElement>('.bar-fill');
      if (!enemy) {
        el.style.display = 'none';
        continue;
      }
      el.style.display = '';
      if (fill) fill.style.width = `${clamp(enemy.hp / enemy.maxHp, 0, 1) * 100}%`;
      const label = el.querySelector<HTMLElement>('.bar-label');
      if (label) label.textContent = `${fmt(Math.max(0, enemy.hp))} / ${fmt(enemy.maxHp)}`;
    }

    for (const el of this.cooldownRow.querySelectorAll<HTMLElement>('.cooldown')) {
      const id = el.dataset.talent!;
      const def = TALENT_BY_ID[id];
      const rank = this.game.state.hero.talents[id] ?? 0;
      const total = def ? talentCooldown(def, rank) : 1;
      const left = snap.cooldowns[id] ?? 0;
      const sweep = el.querySelector<HTMLElement>('.sweep');
      if (sweep) sweep.style.height = `${clamp(left / total, 0, 1) * 100}%`;
      el.classList.toggle('ready', left <= 0);
    }

    if (snap.dead) {
      this.deathVeil.style.display = 'grid';
      const seconds = Math.ceil(snap.deathTimer / 1000);
      replace(this.deathVeil, h('div', {},
        h('h2', {}, t('battle.defeated')),
        h('p', { class: 'dim small' }, t('battle.reviving', { seconds })),
      ));
    } else if (this.deathVeil.style.display !== 'none') {
      this.deathVeil.style.display = 'none';
    }
  }

  /** Rebuilds the textual overlay, but only when something in it changed. */
  private renderOverlay(force: boolean): void {
    const state = this.game.state;
    const snap = this.game.sim.snapshot();
    const zone = zoneById(state.progress.zone) ?? ZONES[0];

    const sig = [
      zone.id, state.progress.stage, state.progress.kills, state.progress.bossActive,
      state.progress.farming, snap.enemies.map((e) => e.def.id).join(','),
      snap.buffs.map((b) => b.talentId).join(),
      Object.keys(state.hero.talents).join(),
    ].join('|');
    if (!force && sig === this.overlaySig) return;
    this.overlaySig = sig;

    this.zoneName.textContent = zoneTitle(zone.id);
    this.zoneStage.textContent = t('battle.stageOf', { stage: state.progress.stage, total: zone.stages });
    replace(this.stageTrack,
      h('span', { class: 'knob' }),
      h('span', { class: 'rail' },
        h('i', { style: `width:${clamp(state.progress.stage / zone.stages, 0, 1) * 100}%` })),
      h('span', { class: 'knob' }));

    // -- enemy plate ------------------------------------------------------
    const front = snap.enemies[0];
    replace(this.enemyPlate,
      front
        ? h('div', { class: 'name' },
            front.boss ? h('span', { class: 'boss-tag' }, t('battle.boss')) : null,
            tKey(front.def.label),
            h('span', { class: 'faint tiny' }, ` ${t('ui.level')} ${front.level}`),
            snap.enemies.length > 1
              ? h('span', { class: 'pack-tag' }, `×${snap.enemies.length}`)
              : null,
          )
        : null,
      ...snap.enemies.map((enemy, index) =>
        h('div', { 'data-pack': String(index), class: index === 0 ? '' : 'pack-minor' },
          bar(enemy.hp / enemy.maxHp, 'enemy-hp', ''))),
    );

    // -- hero plate -------------------------------------------------------
    replace(this.heroPlate,
      h('div', { class: 'name' }, state.hero.name,
        h('span', { class: 'faint tiny' }, ` ${t('ui.level')} ${state.hero.level}`),
        snap.derived.build
          ? h('span', { class: `build-tag build-${snap.derived.build}` },
              tKey(`build.${snap.derived.build}`))
          : null),
      h('div', { class: 'hero-hp' }, bar(snap.heroHp / snap.heroMaxHp, 'hp', '')),
    );

    // -- kill track -------------------------------------------------------
    const total = zone.killsPerStage;
    const done = Math.min(state.progress.kills, total);
    replace(this.killTrack,
      h('div', { class: 'pips' },
        ...Array.from({ length: total }, (_, i) =>
          h('span', { class: `pip ${i < done ? 'on' : ''}` }))),
      h('span', { class: 'tiny faint' },
        state.progress.bossActive ? t('battle.bossIncoming') : t('battle.kills', { done, total })),
    );

    // -- cooldowns --------------------------------------------------------
    const actives = Object.keys(state.hero.talents)
      .filter((id) => TALENT_BY_ID[id]?.kind === 'active' && (state.hero.talents[id] ?? 0) > 0);
    // Named, not just drawn: a row of anonymous circles tells a player that
    // something fired, never what. The name under each one is the difference
    // between an ability and a light.
    replace(this.cooldownRow, ...actives.map((id) =>
      h('div', { class: 'cooldown-slot' },
        h('div', { class: 'cooldown', 'data-talent': id, title: tKey(TALENT_BY_ID[id].label) },
          pixelImg(iconUrl(TALENT_BY_ID[id].icon), ''),
          h('div', { class: 'sweep' }),
        ),
        h('span', { class: 'cd-name' }, tKey(TALENT_BY_ID[id].label)),
      )));

    // -- buffs ------------------------------------------------------------
    replace(this.buffRow, ...snap.buffs.map((b) => {
      // Not every buff comes from a talent - the elixir is a shop item.
      const label = TALENT_BY_ID[b.talentId]?.label;
      return h('div', { class: 'buff' }, label ? tKey(label) : t('shop.elixir'));
    }));

    // -- mode button ------------------------------------------------------
    this.modeBtn.textContent = state.progress.farming ? t('battle.push') : t('battle.hold');
    this.modeBtn.classList.toggle('primary', state.progress.farming);
  }

  // -- travel -------------------------------------------------------------
  private openTravel(): void {
    const state = this.game.state;
    const current = zoneIndex(state.progress.zone);

    // The authored zones, plus every generated chapter the player has
    // already reached and the next one after it - so the list keeps growing
    // without ever printing a thousand rows nobody can travel to.
    const reached = Math.max(zoneIndex(state.progress.highestZone), current);
    const list: ZoneDef[] = [...ZONES];
    for (let i = ZONES.length; i <= reached + 1; i++) {
      const zone = zoneById(endlessId(ENDLESS_FIRST + (i - ZONES.length)));
      if (zone) list.push(zone);
    }

    const cards = list.map((zone, i) => {
      const unlocked = state.hero.level >= zone.levelReq;
      const isCurrent = i === current;
      return h('button', {
        class: `zone-card ${isCurrent ? 'current' : ''} ${unlocked ? '' : 'locked'}`,
        disabled: !unlocked || isCurrent,
        onclick: () => {
          if (this.game.sim.travelTo(zone.id)) {
            this.game.touch();
            this.renderOverlay(true);
            void this.preload();
            close();
          }
        },
      },
        h('div', { class: 'swatch', style: `background:${zone.accent}` }),
        h('div', { class: 'info' },
          h('div', { class: 'zone-title' }, zoneTitle(zone.id)),
          h('div', { class: 'tiny faint' },
            isCurrent ? t('battle.currentZone')
              : unlocked ? t('battle.stageOf', { stage: 1, total: zone.stages })
              : t('battle.locked', { level: zone.levelReq })),
        ),
      );
    });

    const close = openModal({
      title: t('battle.travel'),
      body: h('div', { style: 'display:flex;flex-direction:column;gap:8px' }, ...cards),
    });

    // With fourteen authored zones and a generated tail, the zone the player
    // is standing in is well below the fold. Opening the list scrolled to the
    // top means every trip starts by hunting for where you already are.
    const here = cards[current];
    if (here) here.scrollIntoView({ block: 'center' });
  }
}
