/**
 * The bag.
 *
 * Sorting and filtering happen on a copy; the underlying array keeps drop
 * order so that "newest" stays meaningful. Every item shows an upgrade arrow
 * when it beats what occupies its slot, which is the one piece of information
 * a player actually needs from a grid of eighty icons.
 */

import { fmt } from '../../core/format';
import {
  BASE_BY_ID, EQUIP_SLOTS, type Item, RARITIES, RARITY_INDEX, type Rarity,
  itemScore, sellValue, slotAccepts,
} from '../../data/items';
import { equipSlotsFor } from '../../game/combat';
import type { Game } from '../../game/game';
import { itemName } from '../../game/naming';
import { INVENTORY_CAP } from '../../game/state';
import { sellBelow, sellInventoryItem } from '../../game/shop';
import { t, tKey } from '../../i18n';
import { h, replace } from '../dom';
import { confirmModal, itemCell, itemDetail, openModal, toast } from '../components';

type SortMode = 'power' | 'rarity' | 'slot';

export class InventoryScreen {
  readonly el: HTMLElement;
  private body: HTMLElement;
  private game: Game;
  private sort: SortMode = 'power';
  private filter: Rarity | null = null;

  constructor(game: Game) {
    this.game = game;
    this.body = h('div', { class: 'scroll' });
    this.el = h('div', { class: 'screen' }, this.body);
    game.emitter.on('changed', () => this.update());
  }

  onShow(): void {
    this.update();
  }

  /** The best score currently equipped in any slot this item could occupy. */
  private equippedRival(item: Item): Item | null {
    const slots = equipSlotsFor(item);
    let worst: Item | null = null;
    for (const slot of slots) {
      const current = this.game.state.equipment[slot];
      if (!current) return null;                       // an empty slot always wins
      if (!worst || itemScore(current) < itemScore(worst)) worst = current;
    }
    return worst;
  }

  private isUpgrade(item: Item): boolean {
    const rival = this.equippedRival(item);
    return !rival || itemScore(item) > itemScore(rival);
  }

  update(): void {
    if (!this.el.classList.contains('active')) return;
    const state = this.game.state;

    let items = [...state.inventory];
    if (this.filter) items = items.filter((i) => i.rarity === this.filter);

    items.sort((a, b) => {
      if (this.sort === 'rarity') {
        const diff = RARITY_INDEX[b.rarity] - RARITY_INDEX[a.rarity];
        if (diff !== 0) return diff;
      }
      if (this.sort === 'slot') {
        const diff = (BASE_BY_ID[a.base]?.slot ?? '').localeCompare(BASE_BY_ID[b.base]?.slot ?? '');
        if (diff !== 0) return diff;
      }
      return itemScore(b) - itemScore(a);
    });

    // A control that cannot do anything is not drawn. An empty bag used to
    // open on ten chips and three sell buttons above the words "your bag is
    // empty" - a wall of switches for nothing, which is most of what made
    // this screen feel like work. The chips now offer only the rarities the
    // bag actually holds, sorting appears once there is something to sort,
    // and selling appears once there is something to sell.
    const held = new Set(state.inventory.map((it) => it.rarity));
    const sellable = (['common', 'uncommon', 'rare'] as Rarity[]).filter((r) => held.has(r));
    if (this.filter && !held.has(this.filter)) this.filter = null;

    const sortRow = state.inventory.length > 1
          ? h('div', { class: 'chips', style: 'margin-bottom:8px' },
              ...(['power', 'rarity', 'slot'] as SortMode[]).map((mode) =>
                h('button', {
                  class: `chip ${this.sort === mode ? 'active' : ''}`,
                  onclick: () => { this.sort = mode; this.update(); },
                }, t(`bag.sort${mode[0].toUpperCase()}${mode.slice(1)}` as 'bag.sortPower'))),
            )
          : null;
    const filterRow = held.size > 1
          ? h('div', { class: 'chips' },
              h('button', {
                class: `chip ${this.filter === null ? 'active' : ''}`,
                onclick: () => { this.filter = null; this.update(); },
              }, t('bag.filterAll')),
              ...RARITIES.filter((rarity) => held.has(rarity)).map((rarity) =>
                h('button', {
                  class: `chip ${this.filter === rarity ? 'active' : ''} text-${rarity}`,
                  onclick: () => { this.filter = rarity; this.update(); },
                }, tKey(`rarity.${rarity}`))),
            )
          : null;
    const count = t('bag.count', { count: state.inventory.length, cap: INVENTORY_CAP });

    replace(this.body,
      // With nothing to sort or filter the header panel is a ribbon over an
      // empty white strip, which looks like something failed to load. The
      // count still earns its place against a 120 cap, so it drops to a plain
      // line until there are chips to hang under it.
      sortRow || filterRow
        ? h('div', { class: 'panel tight' },
            h('div', { class: 'panel-title' },
              h('span', {}, t('bag.title')),
              h('span', { class: 'num' }, count),
            ),
            sortRow,
            filterRow,
          )
        : state.inventory.length
          ? h('div', { class: 'tiny dim center' }, `${t('bag.title')} · ${count}`)
          : null,

      items.length
        ? h('div', { class: 'item-list' },
            ...items.map((item) => this.row(item)))
        : h('div', { class: 'panel center dim' }, t('bag.empty')),

      sellable.length
        ? h('div', { class: 'panel' },
            h('div', { class: 'panel-title' }, t('bag.sell')),
            h('div', { class: 'btn-row stretch' },
              ...sellable.map((rarity) =>
                h('button', {
                  class: 'btn small',
                  onclick: () => this.bulkSell(rarity),
                }, t('bag.sellAll', { rarity: tKey(`rarity.${rarity}`) }))),
            ),
          )
        : null,
    );
  }

  /**
   * One item, as a line you can read.
   *
   * A grid of anonymous icons sorts perfectly well and tells the player
   * nothing: eleven tinted squares with a number in the corner are eleven
   * unknowns however carefully they are ordered. The name, the slot and the
   * score against what is already worn are what make a bag a bag.
   */
  private row(item: Item): HTMLElement {
    const base = BASE_BY_ID[item.base];
    const rival = this.equippedRival(item);
    const score = itemScore(item);
    const delta = rival ? score - itemScore(rival) : score;

    // A real button for the same reason the item tiles are: a row in a bag is
    // tapped more than anything else in the game.
    return h('button', {
      class: `item-row rarity-${item.rarity}`,
      type: 'button',
      onclick: () => this.openItem(item),
    },
      itemCell(item, { upgrade: this.isUpgrade(item) }),
      h('div', { class: 'meta' },
        h('div', { class: `name text-${item.rarity}` },
          item.locked ? h('span', { class: 'lock' }, '\u{1F512}') : null,
          itemName(item)),
        h('div', { class: 'tiny faint' },
          `${tKey(`slot.${base?.slot ?? 'weapon'}`)} \u00b7 ${
            tKey(`rarity.${item.rarity}`)} \u00b7 ${t('ui.ilvl', { level: item.ilvl })}`),
      ),
      h('div', { class: 'score' },
        h('div', { class: 'num' }, fmt(score, 0)),
        // Against the piece it would replace, not against nothing: "+4,200"
        // is a decision, "18,400" is trivia.
        h('div', { class: `tiny delta ${delta >= 0 ? 'up' : 'down'}` },
          `${delta >= 0 ? '+' : ''}${fmt(delta, 0)}`),
      ),
    );
  }

  private bulkSell(rarity: Rarity): void {
    confirmModal(t('bag.sell'), t('bag.sellAll', { rarity: tKey(`rarity.${rarity}`) }), () => {
      const { count, gold } = sellBelow(this.game.state, rarity);
      this.game.touch();
      this.update();
      toast(t('bag.soldMany', { count, gold: fmt(gold, 0) }), 'var(--gold)');
    });
  }

  private openItem(item: Item): void {
    const state = this.game.state;
    const rival = this.equippedRival(item);

    const close = openModal({
      title: itemName(item),
      body: itemDetail(item, rival),
      actions: [
        h('button', {
          class: 'btn ghost small',
          onclick: () => {
            item.locked = !item.locked;
            this.game.touch();
            this.update();
            close();
          },
        }, item.locked ? t('bag.unlock') : t('bag.lock')),
        h('button', {
          class: 'btn small',
          onclick: () => {
            const gold = sellInventoryItem(state, item.uid);
            this.game.touch();
            this.update();
            close();
            toast(`+${fmt(gold, 0)}`, 'var(--gold)');
          },
        }, `${t('bag.sell')} · ${fmt(sellValue(item), 0)}`),
        h('button', {
          class: 'btn primary small',
          onclick: () => { this.equip(item); close(); },
        }, t('bag.equip')),
      ],
    });
  }

  private equip(item: Item): void {
    const state = this.game.state;
    const base = BASE_BY_ID[item.base];
    if (!base) return;

    const candidates = EQUIP_SLOTS.filter((slot) => slotAccepts(slot, base.slot));
    if (!candidates.length) return;

    // Fill an empty slot first; otherwise displace the weakest candidate.
    const target = candidates.find((slot) => !state.equipment[slot])
      ?? candidates.reduce((worst, slot) => {
        const a = state.equipment[slot];
        const b = state.equipment[worst];
        if (!a || !b) return slot;
        return itemScore(a) < itemScore(b) ? slot : worst;
      }, candidates[0]);

    const displaced = state.equipment[target];
    state.equipment[target] = item;
    state.inventory = state.inventory.filter((i) => i.uid !== item.uid);
    if (displaced) state.inventory.push(displaced);

    this.game.touch();
    this.update();
    toast(`${t('bag.equip')}: ${itemName(item)}`, 'var(--heal)');
  }
}
