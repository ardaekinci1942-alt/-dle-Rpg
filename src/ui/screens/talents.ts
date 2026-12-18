/** The talent tree: passive ranks and auto-cast abilities. */

import { fmt } from '../../core/format';
import {
  ACTIVE_TALENTS, BRANCHES, type Branch, PASSIVE_TALENTS, TALENTS, type TalentDef,
  rankCost, talentCooldown, talentScale,
} from '../../data/skills';
import { STAT_META, type StatKey } from '../../data/stats';
import type { Game } from '../../game/game';
import { t, tKey } from '../../i18n';
import type { ResearchBranch } from '../../data/research';
import { petsPanel } from './pets';
import { researchPanel } from './research';
import { h, pixelImg, replace } from '../dom';
import { confirmModal, iconUrl, toast } from '../components';

/** Gold charged to refund every spent point; scales with character level. */
const RESET_COST = (level: number) => Math.round(250 * Math.pow(1.08, level));

/**
 * Three tracks behind one tab: the talent tree, the companions and the
 * research tree. They are grouped because they answer the same question - what
 * to do with progress that is not gear - and because a phone cannot carry nine
 * tab targets without them becoming guesses.
 */
export type Track = 'talents' | 'pets' | 'research';

export class TalentsScreen {
  readonly el: HTMLElement;
  private body: HTMLElement;
  private game: Game;
  private branch: Branch = 'fury';
  private track: Track = 'talents';
  private resBranch: ResearchBranch | null = null;

  constructor(game: Game) {
    this.game = game;
    this.body = h('div', { class: 'scroll' });
    this.el = h('div', { class: 'screen' }, this.body);
    game.emitter.on('changed', () => this.update());
  }

  /** Opens straight onto one track, for a shortcut from elsewhere. */
  showTrack(track: Track): void {
    this.track = track;
    this.update();
  }

  onShow(): void {
    this.update();
  }

  private tracks(): HTMLElement {
    return h('div', { class: 'chips branch-tabs' },
      ...(['talents', 'pets', 'research'] as Track[]).map((track) =>
        h('button', {
          class: `chip ${this.track === track ? 'active' : ''}`,
          onclick: () => { this.track = track; this.update(); },
        }, t(`track.${track}` as never))));
  }

  update(): void {
    if (!this.el.classList.contains('active')) return;

    if (this.track === 'pets') {
      replace(this.body, this.tracks(), ...petsPanel(this.game, () => this.update()));
      return;
    }
    if (this.track === 'research') {
      replace(this.body, this.tracks(),
        ...researchPanel(this.game, this.resBranch,
          (b) => { this.resBranch = b; }, () => this.update()));
      return;
    }

    const state = this.game.state;
    const points = state.hero.talentPoints;
    const resetCost = RESET_COST(state.hero.level);

    replace(this.body,
      this.tracks(),
      // A point count and a branch's one-line description are text, not two
      // more boxes. As panels they put 110px of border, padding and shadow
      // between the tabs and the first talent on a screen whose whole job is
      // the talents.
      h('div', { class: `center ${points > 0 ? 'value' : 'tiny dim'}`, style: 'padding:2px 0' },
        points > 0 ? t('talents.points', { points }) : t('talents.noPoints')),

      // Branch tabs: points are never restricted by branch - a hybrid is a
      // legitimate choice - but grouping them is what lets a player see a
      // build in the tree instead of a list of twenty modifiers.
      h('div', { class: 'chips branch-tabs' },
        ...BRANCHES.map((branch) =>
          h('button', {
            class: `chip branch-${branch} ${this.branch === branch ? 'active' : ''}`,
            onclick: () => { this.branch = branch; this.update(); },
          }, tKey(`build.${branch}`))),
      ),

      h('div', { class: 'tiny dim center', style: 'padding:1px 10px 3px' },
        tKey(`build.${this.branch}.desc`)),

      h('div', { class: 'panel' },
        h('div', { class: 'panel-title' }, t('talents.active')),
        h('div', { style: 'display:flex;flex-direction:column;gap:7px' },
          ...ACTIVE_TALENTS.filter((d) => d.branch === this.branch).map((def) => this.talentRow(def)),
        ),
      ),

      h('div', { class: 'panel' },
        h('div', { class: 'panel-title' }, t('talents.passive')),
        h('div', { style: 'display:flex;flex-direction:column;gap:7px' },
          ...PASSIVE_TALENTS.filter((d) => d.branch === this.branch).map((def) => this.talentRow(def)),
        ),
      ),

      h('div', { class: 'panel' },
        h('button', {
          class: 'btn ghost block',
          disabled: state.gold < resetCost,
          onclick: () => this.reset(resetCost),
        }, `${t('talents.reset')} · ${t('talents.resetCost', { cost: fmt(resetCost, 0) })}`),
      ),
    );
  }

  private talentRow(def: TalentDef): HTMLElement {
    const state = this.game.state;
    const rank = state.hero.talents[def.id] ?? 0;
    const locked = state.hero.level < def.levelReq;
    const maxed = rank >= def.maxRank;
    const cost = rankCost(def, rank);
    const affordable = !locked && !maxed && state.hero.talentPoints >= cost;

    const description = def.effect?.type === 'strike'
      ? tKey(def.description, { mult: `${(def.effect.damageMult * talentScale(def, Math.max(1, rank)) * 100).toFixed(0)}%` })
      : tKey(def.description);

    // A talent twenty levels out does not need its full card. Nine of these at
    // full height was 780px of a 1462px screen, and at level one eight of the
    // nine were things the player could do nothing about - so the screen was
    // mostly a list of what it refused. Locked entries keep their name, their
    // icon and the level that opens them, and give up the description until
    // the description is of any use.
    if (locked) {
      return h('div', { class: 'item-row locked' },
        h('div', { class: 'item-cell cell' }, pixelImg(iconUrl(def.icon), '')),
        h('div', { class: 'body' }, h('div', { class: 'name' }, tKey(def.label))),
        h('div', { class: 'tiny dim' }, t('talents.locked', { level: def.levelReq })),
      );
    }

    return h('div', { class: 'item-row' },
      h('div', { class: `item-cell cell ${rank > 0 ? 'rarity-legendary' : ''}` },
        pixelImg(iconUrl(def.icon), '')),
      h('div', { class: 'body' },
        h('div', { class: 'name' }, tKey(def.label)),
        h('div', { class: 'tiny faint' }, description),
        h('div', { class: 'tiny dim' },
          locked
            ? t('talents.locked', { level: def.levelReq })
            : [
                t('talents.rank', { rank, max: def.maxRank }),
                def.kind === 'active' && rank > 0
                  ? t('talents.cooldown', { seconds: (talentCooldown(def, rank) / 1000).toFixed(1) })
                  : null,
                def.perRank ? this.perRankSummary(def) : null,
              ].filter(Boolean).join(' · '),
        ),
      ),
      h('div', { class: 'side' },
        h('button', {
          class: `btn small ${affordable ? 'primary' : ''}`,
          disabled: !affordable,
          onclick: () => this.buy(def, cost),
        }, maxed ? '★' : `+1 · ${cost}`),
      ),
    );
  }

  private perRankSummary(def: TalentDef): string {
    if (!def.perRank) return '';
    return Object.entries(def.perRank)
      .map(([key, value]) => {
        const meta = STAT_META[key as StatKey];
        const text = meta.format === 'percent'
          ? `+${(value * 100).toFixed(1)}%`
          : `+${value}`;
        return `${text} ${tKey(meta.label)}`;
      })
      .join(', ');
  }

  private buy(def: TalentDef, cost: number): void {
    const state = this.game.state;
    if (state.hero.talentPoints < cost) return;
    state.hero.talentPoints -= cost;
    state.hero.talents[def.id] = (state.hero.talents[def.id] ?? 0) + 1;
    this.game.touch();
    this.update();
    toast(`${tKey(def.label)} ${state.hero.talents[def.id]}`, 'var(--gold)');
  }

  private reset(cost: number): void {
    confirmModal(t('talents.reset'), t('talents.resetConfirm'), () => {
      const state = this.game.state;
      if (state.gold < cost) return;
      state.gold -= cost;

      // Refund exactly what was paid, walking each tree back rank by rank so
      // the escalating cost is reversed correctly rather than approximated.
      let refund = 0;
      for (const [id, rank] of Object.entries(state.hero.talents)) {
        const def = TALENTS.find((d) => d.id === id);
        if (!def) continue;
        for (let r = 0; r < rank; r++) refund += rankCost(def, r);
      }
      state.hero.talents = {};
      state.hero.talentPoints += refund;
      this.game.touch();
      this.update();
      toast(t('talents.reset'), 'var(--arcane)');
    });
  }
}
