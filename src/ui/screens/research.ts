/**
 * The research tree.
 *
 * Two levels deep: four branch cards showing what each has actually granted,
 * and, inside one, its nodes with their prerequisites. One node runs at a
 * time, on the save's own clock, which is why the timer keeps moving while the
 * player is on another screen - or away entirely.
 */

import { fmt, fmtClock, pct } from '../../core/format';
import {
  RESEARCH_BRANCHES, type ResearchBranch, type ResearchNode,
  nodesOfBranch, researchGold, researchSeconds,
} from '../../data/research';
import { STAT_META } from '../../data/stats';
import type { Game } from '../../game/game';
import {
  activeResearch, branchTotal, researchLevel, researchUnlocked, skipResearch, startResearch,
} from '../../game/research';
import { t, tKey } from '../../i18n';
import { bar, h, pixelImg } from '../dom';
import { iconUrl, toast } from '../components';

const BRANCH_ICON: Record<ResearchBranch, string> = {
  forge: 'mace', might: 'sword', insight: 'orb', legacy: 'scroll',
};

export function researchPanel(
  game: Game, branch: ResearchBranch | null, onBranch: (b: ResearchBranch | null) => void,
  redraw: () => void,
): HTMLElement[] {
  const state = game.state;
  const running = activeResearch(state);

  const queue = running
    ? h('div', { class: 'panel' },
        h('div', { class: 'panel-title' },
          h('span', {}, t('res.running')),
          h('span', { class: 'num' }, fmtClock(running.remainingMs)),
        ),
        h('div', { class: 'row' },
          h('span', { class: 'label' }, tKey(running.node.label)),
          h('span', { class: 'value num' },
            t('res.toLevel', { level: researchLevel(state, running.node.id) + 1 })),
        ),
        bar(running.fraction, 'xp'),
        h('button', {
          class: 'btn small block', style: 'margin-top:9px',
          disabled: state.gems < running.gems,
          onclick: () => {
            if (skipResearch(state)) {
              game.touch();
              toast(t('res.skipped'), 'var(--heal)');
              redraw();
            }
          },
        }, `${t('res.skip')} · 💎 ${fmt(running.gems, 0)}`),
      )
    : h('div', { class: 'panel tight center' },
        h('span', { class: 'dim small' }, t('res.idle')));

  if (!branch) {
    return [
      queue,
      h('div', { class: 'res-branches' },
        ...RESEARCH_BRANCHES.map((b) =>
          h('button', {
            class: `res-branch ${running?.node.branch === b ? 'on' : ''}`,
            onclick: () => { onBranch(b); redraw(); },
          },
            h('div', { class: 'head' }, t(`res.branch.${b}` as never)),
            pixelImg(iconUrl(BRANCH_ICON[b]), ''),
            h('div', { class: 'pct' }, pct(branchTotal(state, b))),
          )),
      ),
      h('p', { class: 'tiny faint center' }, t('res.hint')),
    ];
  }

  return [
    h('button', { class: 'btn small', onclick: () => { onBranch(null); redraw(); } },
      `◀ ${t('res.allBranches')}`),
    queue,
    ...nodesOfBranch(branch).map((node) => nodeRow(game, node, redraw)),
  ];
}

function nodeRow(game: Game, node: ResearchNode, redraw: () => void): HTMLElement {
  const state = game.state;
  const level = researchLevel(state, node.id);
  const unlocked = researchUnlocked(state, node);
  const maxed = level >= node.maxLevel;
  const gold = researchGold(node, level);
  const meta = STAT_META[node.stat];
  const busy = state.research.active !== null;

  return h('div', { class: `res-node ${unlocked ? '' : 'locked'}` },
    h('div', { class: 'orb' }, pixelImg(iconUrl(node.icon), '')),
    h('div', { class: 'body' },
      h('div', { class: 'nm' }, tKey(node.label)),
      h('div', { class: 'tiny faint' },
        `${tKey(meta.label)} +${pct(node.perLevel * level)}`
        + (maxed ? '' : ` → +${pct(node.perLevel * (level + 1))}`)),
      h('div', { class: 'tiny faint' },
        maxed
          ? t('res.maxed')
          : unlocked
            ? `${fmt(gold, 0)} · ${fmtClock(researchSeconds(node, level) * 1000)}`
            : t('res.needs', { node: node.requires.map((r) => tKey(`res.${r}`)).join(', ') })),
    ),
    h('div', { class: 'side' },
      h('div', { class: 'tiny num faint' }, `${level} / ${node.maxLevel}`),
      maxed
        ? h('span', { class: 'tiny faint' }, '✓')
        : h('button', {
            class: 'btn small primary',
            disabled: !unlocked || busy || state.gold < gold,
            onclick: () => {
              const result = startResearch(state, node.id);
              if (result.ok) {
                game.touch();
                redraw();
              } else {
                toast(t(`res.err.${result.reason}` as never), 'var(--blood)');
              }
            },
          }, t('res.start')),
    ),
  );
}
