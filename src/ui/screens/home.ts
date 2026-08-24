/**
 * The things that used to be behind a tab.
 *
 * The reference this game is measured against puts the whole loop on one
 * screen: you watch the fight, your gear is directly under it, and the forge
 * that eats your gold is under that. Nothing is hunted for. These are the
 * pieces that get stacked below the battle stage to do the same - the deeper
 * screens still exist, but a player never *has* to go looking for the two
 * things they touch every minute.
 */

import { fmt, fmtClock } from '../../core/format';
import { EQUIP_SLOTS, type EquipSlot } from '../../data/items';
import { FORGE_UPGRADES, upgradeCost } from '../../data/upgrades';
import { ACTIVE_TALENTS, talentCooldown, talentScale } from '../../data/skills';
import { STAT_META } from '../../data/stats';
import type { Game } from '../../game/game';
import { itemName } from '../../game/naming';
import { buyUpgrade, forgeLevel } from '../../game/smithy';
import { activeResearch } from '../../game/research';
import { t, tKey } from '../../i18n';
import { bar, h, pixelImg } from '../dom';
import { iconUrl, itemCell, itemDetail, openModal, toast } from '../components';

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
  return h('div', { class: 'panel' },
    h('div', { class: 'panel-title' },
      h('span', {}, t('hero.equipment')),
      h('span', { class: 'tiny faint' }, t('home.tapGear')),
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

/**
 * The abilities the character has learned.
 *
 * Named, described and showing their cooldown. The circles on the stage tell
 * you *when* something fires; this tells you what it was, which is the half
 * that was missing.
 */
export function skillStrip(game: Game): HTMLElement {
  const state = game.state;
  const known = ACTIVE_TALENTS
    .map((def) => ({ def, rank: state.hero.talents[def.id] ?? 0 }))
    .filter(({ rank }) => rank > 0);

  return h('div', { class: 'panel' },
    h('div', { class: 'panel-title' },
      h('span', {}, t('home.skills')),
      h('span', { class: 'tiny faint' }, `${known.length}`),
    ),
    known.length
      ? h('div', { class: 'skill-strip' },
          ...known.map(({ def, rank }) =>
            h('div', { class: 'skill-card' },
              h('div', { class: 'orb' }, pixelImg(iconUrl(def.icon), '')),
              h('div', { class: 'body' },
                h('div', { class: 'nm' }, tKey(def.label)),
                // The strike descriptions carry a {mult} placeholder; an
                // unsubstituted one on screen is worse than no description.
                h('div', { class: 'tiny faint' }, def.effect?.type === 'strike'
                  ? tKey(def.description, {
                      mult: `${(def.effect.damageMult * talentScale(def, rank) * 100).toFixed(0)}%`,
                    })
                  : tKey(def.description)),
              ),
              h('div', { class: 'side tiny num faint' },
                `${talentCooldown(def, rank).toFixed(1)}s`),
            )))
      : h('p', { class: 'tiny faint center' }, t('home.noSkills')),
  );
}

/**
 * The forge, on the home screen.
 *
 * Shows the cheapest upgrade the player can actually afford next rather than a
 * list: the list is still in town, and what belongs here is one button that is
 * always worth pressing. Under it, whatever research is running, because that
 * is the other thing quietly ticking while nobody is looking.
 */
export function forgeStrip(game: Game, redraw: () => void): HTMLElement {
  const state = game.state;

  // The cheapest rank that is not maxed - the natural next purchase, and the
  // one a player would have found by scrolling the town list anyway.
  const options = FORGE_UPGRADES
    .map((def) => ({ def, level: forgeLevel(state, def.id) }))
    .filter(({ def, level }) => level < def.maxLevel)
    .map((entry) => ({ ...entry, cost: upgradeCost(entry.def, entry.level) }))
    .sort((a, b) => a.cost - b.cost);

  const next = options[0];
  const research = activeResearch(state);

  return h('div', { class: 'panel forge-strip' },
    h('div', { class: 'panel-title' },
      h('span', {}, t('town.smithy')),
      h('span', { class: 'tiny faint' }, t('home.forgeHint')),
    ),

    next
      ? h('div', { class: 'item-row', style: 'background:none;border:none;box-shadow:none;padding:0' },
          h('div', { class: 'forge-anvil' }, pixelImg(iconUrl(next.def.icon), '')),
          h('div', { class: 'body' },
            h('div', { class: 'name' }, tKey(next.def.label)),
            h('div', { class: 'tiny faint' },
              `${t('smithy.rank', { level: next.level })} · `
              + `${tKey(STAT_META[next.def.stat].label)} +${(next.def.perLevel * 100).toFixed(1)}%`),
          ),
          h('div', { class: 'side' },
            h('button', {
              class: 'btn small primary',
              disabled: state.gold < next.cost,
              onclick: () => {
                if (buyUpgrade(state, next.def.id).ok) {
                  game.touch();
                  redraw();
                } else {
                  toast(t('smithy.tooPoor'), 'var(--blood)');
                }
              },
            }, `${fmt(next.cost, 0)}`),
          ),
        )
      : h('p', { class: 'tiny faint center' }, t('smithy.allMaxed')),

    research
      ? h('div', { class: 'forge-research' },
          h('div', { class: 'row' },
            h('span', { class: 'label' }, tKey(research.node.label)),
            h('span', { class: 'value num' }, fmtClock(research.remainingMs)),
          ),
          bar(research.fraction, 'xp'))
      : null,
  );
}
