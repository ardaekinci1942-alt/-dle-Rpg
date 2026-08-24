/**
 * Daily dungeons.
 *
 * Each card shows the one thing worth knowing before spending a key: whether
 * this build clears it, and if not, by how much. The forecast is the same
 * calculation the run itself uses, so the card is never lying.
 */

import { fmt, fmtClock } from '../../core/format';
import { DUNGEONS, RESET_HOUR } from '../../data/dungeons';
import type { Game } from '../../game/game';
import { dungeonUnlocked, forecast, keysLeft, payoutFor, refreshKeys, runDungeon } from '../../game/dungeons';
import { t, tKey } from '../../i18n';
import { h, pixelImg } from '../dom';
import { iconUrl, openModal, spriteFace, toast, zoneTitle } from '../components';

/** Card tints, so four dailies read apart at a glance the way the zones do. */
const CARD_TINT: Record<string, string> = {
  anvil_thief: '#8fd46a', ghost_town: '#8f86d8', the_swarm: '#5fc9a8', zombie_rush: '#e29a6a',
};

export function dungeonsPanel(game: Game, redraw: () => void): HTMLElement[] {
  const state = game.state;
  refreshKeys(state);
  const derived = game.sim.derived;

  return [
    h('div', { class: 'panel tight center' },
      h('div', { class: 'panel-title center', style: 'justify-content:center' }, t('dungeon.title')),
      h('p', { class: 'tiny faint' }, t('dungeon.reset', { hour: RESET_HOUR })),
    ),

    ...DUNGEONS.map((def) => {
      const open = dungeonUnlocked(state, def);
      const keys = keysLeft(state, def.id);
      const shot = forecast(state, def, derived);
      const pay = payoutFor(def, shot.level, derived.raw.dungeonYield ?? 0);

      return h('div', {
        class: `dungeon ${open ? '' : 'locked'}`,
        style: `--card:${CARD_TINT[def.id] ?? '#cbd4e0'}`,
      },
        // The guardian, life size. Everything else on the card is a number
        // about it, and a number about nothing is what these cards used to be.
        h('div', { class: 'portrait' }, spriteFace(def.guardian, 64)),
        h('div', { class: 'body' },
          h('div', { class: 'title' }, pixelImg(iconUrl(def.icon), ''), tKey(def.label)),
          h('div', { class: 'sub' }, `${tKey(`enemy.${def.guardian}`)} \u00b7 ${
            open ? t('dungeon.level', { level: shot.level, zone: zoneTitle(def.zone) })
                 : t('dungeon.locked', { level: def.levelReq })}`),
          h('div', { class: 'sub' },
            `${t('dungeon.pays')} ${fmt(pay.amount, 0)} ${t(`mat.${def.reward}` as never)}`),
          open
            ? h('div', { class: `sub ${shot.clears ? 'good' : 'bad'}` }, shot.clears
                ? t('dungeon.clears', { time: shot.timeToKill.toFixed(1) })
                : t('dungeon.tooStrong'))
            : h('span', {}),
        ),
        h('div', { class: 'side' },
          h('div', { class: 'keys' }, pixelImg(iconUrl('key'), ''), `${keys} / ${def.keys}`),
          h('button', {
            class: 'btn small primary',
            disabled: !open || keys <= 0,
            onclick: () => {
              const result = runDungeon(state, def.id, game.sim.derived);
              game.touch();
              if (result.ok) {
                showVictory(def.label, result.payout.amount, def.reward, result.payout.gold);
              } else if (result.reason === 'lost') {
                showDefeat(def.label, result.forecast);
              } else {
                toast(t(`dungeon.err.${result.reason}` as never), 'var(--blood)');
              }
              redraw();
            },
          }, t('dungeon.enter')),
        ),
      );
    }),
  ];
}

function showVictory(label: string, amount: number, reward: string, gold: number): void {
  const close = openModal({
    title: t('dungeon.cleared'),
    body: [
      h('p', { class: 'dim' }, tKey(label)),
      h('div', { class: 'panel tight' },
        h('div', { class: 'row' },
          h('span', { class: 'label' }, t(`mat.${reward}` as never)),
          h('span', { class: 'value num' }, `+${fmt(amount, 0)}`)),
        h('div', { class: 'row' },
          h('span', { class: 'label' }, t('offline.gold')),
          h('span', { class: 'value num' }, `+${fmt(gold, 0)}`)),
      ),
    ],
    actions: [h('button', { class: 'btn primary', onclick: () => close() }, t('ui.confirm'))],
  });
}

/**
 * A loss, with the number that caused it.
 *
 * Being told you failed is useless; being told the guardian outlives you by
 * eleven seconds is a shopping list.
 */
function showDefeat(label: string, shot: ReturnType<typeof forecast>): void {
  const close = openModal({
    title: t('dungeon.failed'),
    body: [
      h('p', { class: 'dim' }, tKey(label)),
      h('div', { class: 'panel tight' },
        h('div', { class: 'row' },
          h('span', { class: 'label' }, t('dungeon.timeToKill')),
          h('span', { class: 'value num' },
            Number.isFinite(shot.timeToKill) ? `${shot.timeToKill.toFixed(1)}s` : '∞')),
        h('div', { class: 'row' },
          h('span', { class: 'label' }, t('dungeon.survival')),
          h('span', { class: 'value num' },
            Number.isFinite(shot.survival) ? `${shot.survival.toFixed(1)}s` : '∞')),
        h('div', { class: 'row' },
          h('span', { class: 'label' }, t('dungeon.limit')),
          h('span', { class: 'value num' }, fmtClock(shot.def.timeLimit * 1000))),
      ),
      h('p', { class: 'tiny faint' }, t('dungeon.keyKept')),
    ],
    actions: [h('button', { class: 'btn primary', onclick: () => close() }, t('ui.confirm'))],
  });
}
