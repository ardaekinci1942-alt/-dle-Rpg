/**
 * The hatchery.
 *
 * Three panels: the bench you are actually riding with, the egg you can spend,
 * and the collection. The odds are printed rather than hidden - a summon the
 * player cannot price is a summon they will resent.
 */

import { fmt, pct } from '../../core/format';
import { RARITIES, type Rarity } from '../../data/items';
import {
  MAX_PET_LEVEL, PETS, PET_BY_ID, PET_SLOTS, hatcheryGoal, summonOdds,
} from '../../data/pets';
import { STAT_META } from '../../data/stats';
import type { Game } from '../../game/game';
import { equipPet, petLevel, petsOwned, shardsToLevel, summonPet, unequipPet } from '../../game/pets';
import { t, tKey } from '../../i18n';
import { bar, h } from '../dom';
import { openModal, spriteFace, toast } from '../components';

/** Builds the companion screen; `redraw` re-runs whatever is hosting it. */
export function petsPanel(game: Game, redraw: () => void): HTMLElement[] {
  const state = game.state;
  const owned = petsOwned(state);

  const summon = (times: number) => {
    const results = [];
    for (let i = 0; i < times && state.eggs > 0; i++) {
      const result = game.sim.roll((rng) => summonPet(state, rng));
      if (result) results.push(result);
    }
    if (!results.length) {
      toast(t('pet.noEggs'), 'var(--blood)');
      return;
    }
    game.touch();
    showSummonResults(results);
    redraw();
  };

  return [
    // -- the bench --------------------------------------------------------
    h('div', { class: 'panel' },
      h('div', { class: 'panel-title' },
        h('span', {}, t('pet.bench')),
        h('span', { class: 'num' }, `${owned} / ${PETS.length}`),
      ),
      h('div', { class: 'pet-bench' },
        ...Array.from({ length: PET_SLOTS }, (_, slot) => {
          const id = state.pets.equipped[slot];
          const def = id ? PET_BY_ID[id] : null;
          if (!def) {
            return h('button', { class: 'pet-slot empty' },
              h('span', { class: 'tiny faint' }, t('pet.empty')));
          }
          return h('button', {
            class: `pet-slot rarity-${def.rarity}`,
            onclick: () => { unequipPet(state, slot); game.touch(); redraw(); },
          },
            spriteFace(def.sprite, 46),
            h('span', { class: 'lv' }, `Lv ${petLevel(state, def.id)}`),
          );
        }),
      ),
      h('p', { class: 'tiny faint center', style: 'margin-top:7px' }, t('pet.benchHint')),
    ),

    // -- the hatchery -----------------------------------------------------
    h('div', { class: 'panel' },
      h('div', { class: 'panel-title' },
        h('span', {}, t('pet.hatchery', { level: state.pets.summonLevel })),
        h('span', { class: 'num' },
          `${state.pets.summonProgress} / ${hatcheryGoal(state.pets.summonLevel)}`),
      ),
      bar(state.pets.summonProgress / hatcheryGoal(state.pets.summonLevel), 'xp'),
      h('div', { class: 'row' },
        h('span', { class: 'label' }, t('pet.eggs')),
        h('span', { class: 'value num' }, fmt(state.eggs, 0)),
      ),
      h('div', { class: 'btn-row stretch', style: 'margin-top:8px' },
        h('button', {
          class: 'btn primary', disabled: state.eggs < 1, onclick: () => summon(1),
        }, t('pet.summon1')),
        h('button', {
          class: 'btn primary', disabled: state.eggs < 5, onclick: () => summon(5),
        }, t('pet.summon5')),
      ),
      h('button', {
        class: 'btn small block', style: 'margin-top:8px',
        onclick: () => showOdds(state.pets.summonLevel),
      }, t('pet.odds')),
      h('p', { class: 'tiny faint center', style: 'margin-top:7px' }, t('pet.hatcheryHint')),
    ),

    // -- the collection ---------------------------------------------------
    h('div', { class: 'panel' },
      h('div', { class: 'panel-title' }, t('pet.collection')),
      h('div', { class: 'pet-grid' },
        ...PETS.map((def) => {
          const level = petLevel(state, def.id);
          const equipped = state.pets.equipped.includes(def.id);
          if (level <= 0) {
            return h('div', { class: 'pet-card locked' },
              spriteFace(def.sprite, 44),
              h('span', { class: 'nm' }, '???'),
              h('span', { class: 'tiny faint' }, tKey(`rarity.${def.rarity}`)));
          }
          return h('button', {
            class: `pet-card rarity-${def.rarity} ${equipped ? 'on' : ''}`,
            onclick: () => showPet(game, def.id, redraw),
          },
            spriteFace(def.sprite, 44),
            h('span', { class: 'nm' }, tKey(def.label)),
            h('span', { class: 'tiny', style: 'color:#1d2130;font-weight:800' }, `Lv ${level}`),
          );
        }),
      ),
    ),
  ];
}

/** The card for one owned companion: what it grants, and where to put it. */
function showPet(game: Game, id: string, redraw: () => void): void {
  const state = game.state;
  const def = PET_BY_ID[id];
  const level = petLevel(state, id);
  const banked = state.pets.owned[id]?.shards ?? 0;
  const need = shardsToLevel(level);

  const close = openModal({
    title: tKey(def.label),
    body: [
      h('div', { class: 'item-row' },
        h('div', { class: `item-cell cell rarity-${def.rarity}` }, spriteFace(def.sprite, 42)),
        h('div', { class: 'body' },
          h('div', { class: `name text-${def.rarity}` }, tKey(def.label)),
          h('div', { class: 'tiny faint' },
            `${tKey(`rarity.${def.rarity}`)} · ${t('pet.level', { level })}`),
        ),
      ),
      level < MAX_PET_LEVEL
        ? h('div', {},
            h('div', { class: 'tiny faint' }, t('pet.toNext', { have: banked, need })),
            bar(banked / need, 'xp'))
        : h('div', { class: 'tiny faint' }, t('pet.maxed')),
      h('div', { class: 'panel tight' },
        h('div', { class: 'panel-title' }, t('pet.grants')),
        ...Object.entries(def.perLevel).map(([key, value]) => {
          const meta = STAT_META[key as keyof typeof STAT_META];
          const total = (value as number) * level;
          return h('div', { class: 'row' },
            h('span', { class: 'label' }, tKey(meta.label)),
            h('span', { class: 'value num' },
              meta.format === 'percent' ? `+${pct(total)}` : `+${fmt(total, 1)}`));
        }),
      ),
    ],
    actions: Array.from({ length: PET_SLOTS }, (_, slot) =>
      h('button', {
        class: 'btn small',
        onclick: () => {
          equipPet(state, id, slot);
          game.touch();
          close();
          redraw();
        },
      }, t('pet.toSlot', { slot: slot + 1 }))),
  });
}

/** The odds table, exactly as the summon uses it. */
function showOdds(level: number): void {
  const odds = summonOdds(level);
  openModal({
    title: t('pet.oddsTitle', { level }),
    body: [
      h('p', { class: 'tiny faint center' }, t('pet.oddsHint')),
      h('div', { class: 'odds' },
        ...RARITIES.map((rarity: Rarity) =>
          h('div', { class: `odd rarity-${rarity}` },
            h('span', {}, tKey(`rarity.${rarity}`)),
            h('span', { class: 'num' }, `${(odds[rarity] * 100).toFixed(2)}%`)))),
    ],
  });
}

/** What came out of the eggs. */
function showSummonResults(results: ReturnType<typeof summonPet>[]): void {
  const rows = results.filter(Boolean).map((r) => {
    const result = r!;
    return h('div', { class: 'item-row' },
      h('div', { class: `item-cell cell rarity-${result.def.rarity}` },
        spriteFace(result.def.sprite, 42)),
      h('div', { class: 'body' },
        h('div', { class: `name text-${result.def.rarity}` }, tKey(result.def.label)),
        h('div', { class: 'tiny faint' },
          result.isNew ? t('pet.new') : t('pet.duplicate', { level: result.level })),
      ),
    );
  });
  const close = openModal({
    title: t('pet.summoned'),
    body: rows.length ? rows : [h('p', { class: 'dim' }, t('pet.noEggs'))],
    actions: [h('button', { class: 'btn primary', onclick: () => close() }, t('ui.confirm'))],
  });
}
