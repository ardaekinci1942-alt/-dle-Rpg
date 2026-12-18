/**
 * The two strips that sit under the battle stage.
 *
 * The home screen carries the loop: you watch the fight, the numbers it
 * produces are right under it, and your gear is under that. Everything else
 * lives on its own screen with a badge on the tab when it wants attention -
 * a panel that repeats what is already on screen is clutter, not access.
 */

import { fmt } from '../../core/format';
import { EQUIP_SLOTS, type EquipSlot } from '../../data/items';
import type { Game } from '../../game/game';
import { itemName } from '../../game/naming';
import { t, tKey } from '../../i18n';
import { h, pixelImg } from '../dom';
import { iconUrl, itemCell, itemDetail, openModal } from '../components';

/**
 * Live numbers between the fight and the panels.
 *
 * Damage per second, effective health, crit and overall power - the four a
 * player checks after every drop. They exist elsewhere on the hero sheet, but
 * the point of a read-out is being where the fight is.
 */
export function hudStrip(game: Game): HTMLElement {
  const d = game.sim.derived;
  const dps = d.attack / d.attackInterval * (1 + d.critChance * (d.critDamage - 1));
  // Named, not just drawn. Four numbers behind four small icons - two of them
  // the same sword - is a row nobody can read: the player cannot tell which
  // one is their damage and which their crit, so none of the four mean
  // anything and the strip may as well not be there.
  const cell = (kind: string, icon: string, label: string, value: string) =>
    h('div', { class: `cell ${kind}` },
      pixelImg(iconUrl(icon), ''),
      h('div', { class: 'cell-text' },
        h('div', { class: 'cell-label' }, label),
        h('div', { class: 'cell-value' }, value)));

  return h('div', { class: 'hud' },
    cell('dps', 'sword', t('hud.dps'), fmt(dps, 0)),
    cell('hp', 'potion_health', t('hud.hp'), fmt(d.maxHp, 0)),
    cell('crit', 'dagger', t('hud.crit'), `${Math.round(d.critChance * 100)}%`),
    cell('pow', 'shard', t('hud.power'), fmt(d.power, 0)),
  );
}

/**
 * The nine worn pieces, laid out as a grid under the stage.
 *
 * The same tiles the hero sheet uses; tapping one opens the same card. What is
 * new is only where it sits, which turns out to be most of what "I can find
 * everything" means.
 */
export function gearStrip(game: Game, redraw: () => void): HTMLElement {
  const state = game.state;
  // A hint is for somebody who has not done the thing yet. "Tap to inspect"
  // sat in the ribbon for the life of the save, in caps, on the screen the
  // player looks at most - an instruction turns into decoration the second
  // reading it changes nothing. Three pieces of gear in is past the point of
  // needing to be told what a gear tile does.
  const worn = EQUIP_SLOTS.filter((slot) => state.equipment[slot]).length;
  return h('div', { class: 'panel' },
    h('div', { class: 'panel-title' },
      h('span', {}, t('hero.equipment')),
      worn < 3 ? h('span', { class: 'tiny faint' }, t('home.tapGear')) : null,
    ),
    h('div', { class: 'gear-strip' },
      ...EQUIP_SLOTS.map((slot) => {
        const item = state.equipment[slot];
        return h('div', { class: 'gear-cell' },
          // No placeholder text inside the tile: the slot is already named
          // under it, and printing it twice is how a grid starts looking busy.
          itemCell(item, { onClick: () => item && showWorn(game, slot, redraw) }),
          h('span', { class: 'slot-name' }, tKey(`slot.${slot}`)),
        );
      }),
    ),
  );
}

function showWorn(game: Game, slot: EquipSlot, redraw: () => void): void {
  const state = game.state;
  const item = state.equipment[slot];
  if (!item) return;
  const close = openModal({
    title: itemName(item),
    body: itemDetail(item, null),
    actions: [
      h('button', {
        class: 'btn ghost',
        onclick: () => {
          state.equipment[slot] = null;
          state.inventory.push(item);
          game.touch();
          close();
          redraw();
        },
      }, t('hero.unequip')),
      h('button', { class: 'btn primary', onclick: () => close() }, t('ui.confirm')),
    ],
  });
}

