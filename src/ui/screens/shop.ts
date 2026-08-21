/** The merchant: rotating gear stock, consumables and the shard cache. */

import { fmt, fmtClock } from '../../core/format';
import type { Item } from '../../data/items';
import type { Game } from '../../game/game';
import { itemName } from '../../game/naming';
import { INVENTORY_CAP } from '../../game/state';
import {
  CACHE_COST, ELIXIR_DURATION_MS, ELIXIR_STATS, POTION_HEAL_PCT, POTION_PRICES, type PotionKind,
  buyCache, buyItem, buyPotion, rerollCost, rerollShop,
} from '../../game/shop';
import { t } from '../../i18n';
import { h, pixelImg, replace } from '../dom';
import { iconUrl, itemDetail, itemRow, openModal, toast } from '../components';

export class ShopScreen {
  readonly el: HTMLElement;
  private body: HTMLElement;
  private game: Game;
  private timer = 0;

  constructor(game: Game) {
    this.game = game;
    this.body = h('div', { class: 'scroll' });
    this.el = h('div', { class: 'screen' }, this.body);
    game.emitter.on('changed', () => this.update());
  }

  onShow(): void {
    this.update();
    // The restock clock ticks once a second while the screen is open; there is
    // no reason to keep an interval alive behind the battle view.
    this.timer = window.setInterval(() => this.updateClock(), 1000);
  }

  onHide(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = 0;
  }

  private updateClock(): void {
    const el = this.body.querySelector<HTMLElement>('[data-restock]');
    if (el) {
      el.textContent = t('shop.refreshIn', {
        time: fmtClock(this.game.state.shop.refreshAt - Date.now()),
      });
    }
  }

  update(): void {
    if (!this.el.classList.contains('active')) return;
    const state = this.game.state;
    const reroll = rerollCost(state);

    replace(this.body,
      // -- gear -----------------------------------------------------------
      h('div', { class: 'panel' },
        h('div', { class: 'panel-title' },
          h('span', {}, t('shop.gear')),
          h('span', { class: 'num', 'data-restock': '' },
            t('shop.refreshIn', { time: fmtClock(state.shop.refreshAt - Date.now()) })),
        ),
        h('div', { style: 'display:flex;flex-direction:column;gap:7px' },
          ...state.shop.stock.map((entry) => this.stockRow(entry.item, entry.price, entry.sold)),
        ),
        h('button', {
          class: 'btn block',
          style: 'margin-top:10px',
          disabled: state.gold < reroll,
          onclick: () => {
            const result = rerollShop(state);
            if (result.ok) {
              this.game.touch();
              this.update();
            } else {
              toast(t('shop.tooPoor'), 'var(--blood)');
            }
          },
        }, `${t('shop.reroll')} · ${t('shop.rerollCost', { cost: fmt(reroll, 0) })}`),
      ),

      // -- cache ----------------------------------------------------------
      h('div', { class: 'panel' },
        h('div', { class: 'panel-title' }, t('shop.cache')),
        h('div', { class: 'item-row' },
          h('div', { class: 'item-cell cell rarity-legendary' }, pixelImg(iconUrl('lootbox'), '')),
          h('div', { class: 'body' },
            h('div', { class: 'name' }, t('shop.cache')),
            h('div', { class: 'tiny faint' }, t('shop.cacheDesc')),
          ),
          h('div', { class: 'side' },
            h('button', {
              class: 'btn small primary',
              disabled: state.shards < CACHE_COST,
              onclick: () => this.openCache(),
            }, t('shop.cacheCost', { cost: CACHE_COST })),
          ),
        ),
      ),

      // -- consumables ----------------------------------------------------
      h('div', { class: 'panel' },
        h('div', { class: 'panel-title' }, t('shop.potions')),
        this.potionRow('health', 'potion_health', t('shop.potionHealth'),
          t('shop.potionHealthDesc', { pct: `${Math.round(POTION_HEAL_PCT * 100)}%` })),
        this.potionRow('mana', 'potion_mana', t('shop.potionMana'), t('shop.potionManaDesc')),
        this.potionRow('elixir', 'elixir', t('shop.elixir'),
          t('shop.elixirDesc', { minutes: Math.round(ELIXIR_DURATION_MS / 60000) })),
      ),
    );
  }

  private stockRow(item: Item, price: number, sold: boolean): HTMLElement {
    const state = this.game.state;
    const affordable = state.gold >= price && !sold && state.inventory.length < INVENTORY_CAP;

    return itemRow(item,
      h('button', {
        class: `btn small ${affordable ? 'primary' : ''}`,
        disabled: sold,
        onclick: (e: Event) => {
          e.stopPropagation();
          const result = buyItem(state, item.uid, INVENTORY_CAP);
          if (result.ok) {
            this.game.touch();
            this.update();
            toast(`${t('shop.buy')}: ${itemName(item)}`, 'var(--gold)');
          } else {
            toast(result.reason === 'gold' ? t('shop.tooPoor') : t('shop.bagFull'), 'var(--blood)');
          }
        },
      }, sold ? t('shop.sold') : fmt(price, 0)),
      () => {
        openModal({ title: itemName(item), body: itemDetail(item, null) });
      },
    );
  }

  private potionRow(kind: PotionKind, iconName: string, title: string, desc: string): HTMLElement {
    const state = this.game.state;
    const price = POTION_PRICES[kind];
    const owned = state.shop.potions[kind];

    return h('div', { class: 'item-row', style: 'margin-bottom:7px' },
      h('div', { class: 'item-cell cell rarity-uncommon' }, pixelImg(iconUrl(iconName), '')),
      h('div', { class: 'body' },
        h('div', { class: 'name' }, title),
        h('div', { class: 'tiny faint' }, desc),
        h('div', { class: 'tiny dim' }, t('shop.owned', { count: owned })),
      ),
      h('div', { class: 'side', style: 'display:flex;flex-direction:column;gap:4px' },
        h('button', {
          class: 'btn small',
          disabled: state.gold < price,
          onclick: () => {
            if (buyPotion(state, kind).ok) {
              this.game.touch();
              this.update();
            } else {
              toast(t('shop.tooPoor'), 'var(--blood)');
            }
          },
        }, fmt(price, 0)),
        h('button', {
          class: 'btn small ghost',
          disabled: owned <= 0,
          onclick: () => this.usePotion(kind),
        }, t('shop.use')),
      ),
    );
  }

  /**
   * Consumables act on the live simulation rather than the save alone, so they
   * go through the sim's own state: a heal has to respect the current max hp,
   * and clearing cooldowns has to touch the running fight.
   */
  private usePotion(kind: PotionKind): void {
    const state = this.game.state;
    if (state.shop.potions[kind] <= 0) return;
    const sim = this.game.sim;

    if (kind === 'health') {
      const heal = Math.round(sim.derived.maxHp * POTION_HEAL_PCT);
      state.hero.hp = Math.min(sim.derived.maxHp, state.hero.hp + heal);
      toast(`+${fmt(heal, 0)}`, 'var(--heal)');
    } else if (kind === 'mana') {
      for (const id of Object.keys(sim.cooldowns)) sim.cooldowns[id] = 0;
      toast(t('shop.potionMana'), 'var(--arcane)');
    } else {
      state.buffs = state.buffs.filter((b) => b.talentId !== 'elixir');
      state.buffs.push({
        talentId: 'elixir',
        stats: { ...ELIXIR_STATS },
        expiresAt: state.playtimeMs + ELIXIR_DURATION_MS,
      });
      sim.invalidate();
      toast(t('shop.elixir'), 'var(--gold)');
    }

    state.shop.potions[kind]--;
    this.game.touch();
    this.update();
  }

  private openCache(): void {
    const result = buyCache(this.game.state);
    if (!result.ok) {
      toast(result.reason === 'shards' ? t('shop.noShards') : t('shop.bagFull'), 'var(--blood)');
      return;
    }
    this.game.touch();
    this.update();
    openModal({ title: t('shop.cache'), body: itemDetail(result.item, null) });
  }
}
