/**
 * The town: everything the player does between fights.
 *
 * Three panels behind one tab rather than three tabs, because they share a
 * single question - what to do with what the last hour produced - and a phone
 * cannot carry eight tab targets without them becoming thumb-sized guesses.
 */

import { fmt, fmtClock, pct } from '../../core/format';
import { type Item, type Rarity, itemQuality } from '../../data/items';
import { FORGE_UPGRADES, MAX_PLUS, upgradeCost } from '../../data/upgrades';
import { QUEST_BY_ID } from '../../data/quests';
import { STAT_META } from '../../data/stats';
import type { Game } from '../../game/game';
import { itemName } from '../../game/naming';
import { INVENTORY_CAP } from '../../game/state';
import {
  CACHE_COST, ELIXIR_DURATION_MS, ELIXIR_STATS, POTION_HEAL_PCT, POTION_PRICES,
  type PotionKind, buyCache, buyItem, buyPotion, rerollCost, rerollShop,
} from '../../game/shop';
import {
  buyUpgrade, enhance, enhanceCosts, forgeLevel, reforge, reforgePrice, salvageBelow,
} from '../../game/smithy';
import { claimQuest, questComplete, questProgress, questReward } from '../../game/quests';
import { dungeonsPanel } from './dungeons';
import { t, tKey } from '../../i18n';
import { bar, h, pixelImg, replace } from '../dom';
import { iconUrl, itemDetail, itemRow, openModal, toast } from '../components';

type Panel = 'shop' | 'smithy' | 'quests' | 'dungeons';

export class TownScreen {
  readonly el: HTMLElement;
  private body: HTMLElement;
  private game: Game;
  private panel: Panel = 'quests';
  private timer = 0;

  constructor(game: Game) {
    this.game = game;
    this.body = h('div', { class: 'scroll' });
    this.el = h('div', { class: 'screen' }, this.body);
    game.emitter.on('changed', () => this.update());
  }

  /** Opens straight onto one panel, for a shortcut from elsewhere. */
  showPanel(panel: Panel): void {
    this.panel = panel;
    this.update();
  }

  onShow(): void {
    this.update();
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

    replace(this.body,
      h('div', { class: 'chips branch-tabs' },
        ...(['quests', 'smithy', 'shop', 'dungeons'] as Panel[]).map((panel) =>
          h('button', {
            class: `chip ${this.panel === panel ? 'active' : ''}`,
            onclick: () => { this.panel = panel; this.update(); },
          }, tKey(`town.${panel}`))),
      ),
      ...(this.panel === 'shop' ? this.shopPanel()
        : this.panel === 'smithy' ? this.smithyPanel()
        : this.panel === 'dungeons' ? dungeonsPanel(this.game, () => this.update())
        : this.questPanel()),
    );
  }

  // ======================================================================
  // quests
  // ======================================================================
  private questPanel(): (HTMLElement | null)[] {
    const state = this.game.state;

    return [
      h('div', { class: 'panel tight' },
        h('div', { class: 'tiny dim' }, tKey('quest.intro')),
      ),
      ...state.quests.map((quest, index) => {
        const template = QUEST_BY_ID[quest.id];
        if (!template) return h('span', {});
        const progress = questProgress(state, quest);
        const done = questComplete(state, quest);
        const reward = questReward(state, quest);

        return h('div', { class: `panel quest ${done ? 'quest-done' : ''}` },
          h('div', { class: 'item-row', style: 'background:none;border:none;padding:0' },
            h('div', { class: `item-cell cell ${done ? 'rarity-legendary' : ''}` },
              pixelImg(iconUrl(template.icon), '')),
            h('div', { class: 'body' },
              h('div', { class: 'name' }, tKey(template.label, { n: quest.target })),
              h('div', { class: 'tiny faint' },
                `${fmt(Math.min(progress, quest.target), 0)} / ${fmt(quest.target, 0)}`),
            ),
            // No greyed "in progress" button on the other two cards: the
            // count and the bar below already say where the contract stands,
            // and a button that cannot be pressed only spends the third of
            // the card where the one that can would go.
            done
              ? h('div', { class: 'side' },
                  h('button', {
                    class: 'btn small primary',
                    onclick: () => this.claim(index),
                  }, tKey('quest.claim')))
              : null,
          ),
          bar(progress / quest.target, '', ''),
          h('div', { class: 'quest-reward tiny' },
            h('span', {}, `${t('ui.gold')} ${fmt(reward.gold, 0)}`),
            reward.shards ? h('span', {}, `${t('ui.shards')} ${reward.shards}`) : null,
            reward.dust ? h('span', {}, `${tKey('mat.dust')} ${fmt(reward.dust, 0)}`) : null,
            h('span', {}, `${t('hero.xp')} ${fmt(reward.xp, 0)}`),
          ),
        );
      }),
      state.lifetime.questsDone
        ? h('div', { class: 'panel tight center tiny faint' },
            tKey('quest.completed', { count: state.lifetime.questsDone }))
        : null,
    ];
  }

  private claim(index: number): void {
    const result = claimQuest(this.game.state, index);
    if (!result.ok) return;
    this.game.touch();
    this.update();
    toast(tKey('quest.claimed', { gold: fmt(result.reward.gold, 0) }), 'var(--gold)');
  }

  // ======================================================================
  // smithy
  // ======================================================================
  private smithyPanel(): HTMLElement[] {
    const state = this.game.state;
    const worn = Object.entries(state.equipment)
      .filter(([, item]) => item) as [string, Item][];

    return [
      h('div', { class: 'panel tight' },
        h('div', { class: 'tiny dim' }, tKey('forge.intro')),
        h('div', { class: 'mats' },
          h('span', {}, pixelImg(iconUrl('mace'), ''),
            ` ${tKey('mat.dust')} ${fmt(state.materials.dust, 0)}`),
          h('span', {}, pixelImg(iconUrl('shard'), ''),
            ` ${tKey('mat.essence')} ${fmt(state.materials.essence, 0)}`),
        ),
      ),

      // -- permanent upgrades ---------------------------------------------
      h('div', { class: 'panel' },
        h('div', { class: 'panel-title' }, tKey('forge.upgrades')),
        h('div', { style: 'display:flex;flex-direction:column;gap:7px' },
          ...FORGE_UPGRADES.map((def) => {
            const level = forgeLevel(state, def.id);
            const cost = upgradeCost(def, level);
            const maxed = level >= def.maxLevel;
            const meta = STAT_META[def.stat];
            const current = def.perLevel * level;

            // "Buy max" carried the same disabled condition as "buy one", so it
            // was enabled exactly when it did the same thing - a duplicate
            // control, stacked under the price, doubling the height of every
            // row. Six of them greyed out is what the smithy opened on. It
            // appears once it would actually buy more than one.
            const bulk = !maxed && level + 1 < def.maxLevel
              && cost + upgradeCost(def, level + 1) <= state.gold;

            return h('div', { class: 'item-row' },
              h('div', { class: `item-cell cell ${level > 0 ? 'rarity-rare' : ''}` },
                pixelImg(iconUrl(def.icon), '')),
              h('div', { class: 'body' },
                h('div', { class: 'name' }, tKey(def.label)),
                h('div', { class: 'tiny faint' }, tKey(def.description)),
                h('div', { class: 'tiny dim num' },
                  `${tKey('forge.level', { level })} · ${tKey(meta.label)} +${pct(current, 0)}`),
              ),
              h('div', { class: 'side', style: 'display:flex;flex-direction:column;gap:4px' },
                h('button', {
                  class: `btn small ${state.gold >= cost && !maxed ? 'primary' : ''}`,
                  disabled: maxed || state.gold < cost,
                  onclick: () => this.buyForge(def.id, 1),
                }, maxed ? '★' : fmt(cost, 0)),
                bulk
                  ? h('button', {
                      class: 'btn small ghost',
                      onclick: () => this.buyForge(def.id, 'max'),
                    }, tKey('forge.max'))
                  : null,
              ),
            );
          }),
        ),
      ),

      // -- enhancement -----------------------------------------------------
      h('div', { class: 'panel' },
        h('div', { class: 'panel-title' }, tKey('forge.enhance')),
        worn.length
          ? h('div', { style: 'display:flex;flex-direction:column;gap:7px' },
              ...worn.map(([slot, item]) => this.enhanceRow(slot, item)))
          : h('div', { class: 'center dim small' }, tKey('forge.nothingWorn')),
      ),

      // -- salvage ---------------------------------------------------------
      h('div', { class: 'panel' },
        h('div', { class: 'panel-title' }, tKey('forge.salvage')),
        h('p', { class: 'tiny faint' }, tKey('forge.salvageHint')),
        h('div', { class: 'btn-row stretch', style: 'margin-top:8px' },
          ...(['common', 'uncommon', 'rare'] as Rarity[]).map((rarity) =>
            h('button', {
              class: 'btn small',
              onclick: () => this.salvage(rarity),
            }, tKey(`rarity.${rarity}`))),
        ),
      ),
    ];
  }

  private enhanceRow(slot: string, item: Item): HTMLElement {
    const state = this.game.state;
    const plus = item.plus ?? 0;
    const { gold, dust } = enhanceCosts(item);
    const maxed = plus >= MAX_PLUS;
    const affordable = !maxed && state.gold >= gold && state.materials.dust >= dust;
    const price = reforgePrice(item);

    return h('div', { class: 'item-row' },
      h('div', { class: `item-cell cell rarity-${item.rarity}` }, pixelImg(iconUrl(
        // reuse the item's own icon
        (item.base && iconFor(item)) || 'lootbox'), '')),
      h('div', { class: 'body' },
        h('div', { class: `name text-${item.rarity}` },
          itemName(item), plus > 0 ? h('span', { class: 'plus' }, `+${plus}`) : null),
        h('div', { class: 'tiny faint' },
          `${tKey(`slot.${slot}`)} · ${t('item.quality')} ${Math.round(itemQuality(item) * 100)}%`),
        h('div', { class: 'tiny dim num' },
          maxed ? tKey('forge.maxPlus')
            : `${fmt(gold, 0)} ${t('ui.gold').toLowerCase()} · ${dust} ${tKey('mat.dust').toLowerCase()}`),
      ),
      h('div', { class: 'side', style: 'display:flex;flex-direction:column;gap:4px' },
        h('button', {
          class: `btn small ${affordable ? 'primary' : ''}`,
          disabled: !affordable,
          onclick: () => this.enhance(item),
        }, maxed ? '★' : `+${plus + 1}`),
        h('button', {
          class: 'btn small ghost',
          disabled: state.materials.essence < price,
          title: tKey('forge.reforgeHint'),
          onclick: () => this.reforge(item, price),
        }, `⟳ ${price}`),
      ),
    );
  }

  private buyForge(id: string, count: number | 'max'): void {
    const result = buyUpgrade(this.game.state, id, count);
    if (!result.ok) {
      toast(t('shop.tooPoor'), 'var(--blood)');
      return;
    }
    this.game.touch();
    this.update();
  }

  private enhance(item: Item): void {
    const result = enhance(this.game.state, item);
    if (!result.ok) {
      toast(result.reason === 'dust' ? tKey('forge.needDust') : t('shop.tooPoor'), 'var(--blood)');
      return;
    }
    this.game.touch();
    this.update();
    toast(`${itemName(item)} +${item.plus}`, 'var(--gold)');
  }

  private reforge(item: Item, price: number): void {
    const before = itemQuality(item);
    const result = reforge(this.game.state, item);
    if (!result.ok) {
      toast(tKey('forge.needEssence'), 'var(--blood)');
      return;
    }
    this.game.touch();
    this.update();
    const after = itemQuality(item);
    toast(tKey('forge.reforged', { before: Math.round(before * 100), after: Math.round(after * 100) }),
      after >= before ? 'var(--heal)' : 'var(--text-dim)');
    void price;
  }

  private salvage(rarity: Rarity): void {
    const result = salvageBelow(this.game.state, rarity);
    this.game.touch();
    this.update();
    toast(tKey('forge.salvaged', {
      count: result.count, dust: fmt(result.dust, 0), essence: fmt(result.essence, 0),
    }), 'var(--arcane)');
  }

  // ======================================================================
  // shop
  // ======================================================================
  private shopPanel(): HTMLElement[] {
    const state = this.game.state;
    const reroll = rerollCost(state);

    return [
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
            if (rerollShop(state).ok) {
              this.game.touch();
              this.update();
            } else {
              toast(t('shop.tooPoor'), 'var(--blood)');
            }
          },
        }, `${t('shop.reroll')} · ${t('shop.rerollCost', { cost: fmt(reroll, 0) })}`),
      ),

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

      h('div', { class: 'panel' },
        h('div', { class: 'panel-title' }, t('shop.potions')),
        this.potionRow('health', 'potion_health', t('shop.potionHealth'),
          t('shop.potionHealthDesc', { pct: `${Math.round(POTION_HEAL_PCT * 100)}%` })),
        this.potionRow('mana', 'potion_mana', t('shop.potionMana'), t('shop.potionManaDesc')),
        this.potionRow('elixir', 'elixir', t('shop.elixir'),
          t('shop.elixirDesc', { minutes: Math.round(ELIXIR_DURATION_MS / 60000) })),
      ),
    ];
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
            state.lifetime.goldSpent += price;
            this.game.touch();
            this.update();
            toast(`${t('shop.buy')}: ${itemName(item)}`, 'var(--gold)');
          } else {
            toast(result.reason === 'gold' ? t('shop.tooPoor') : t('shop.bagFull'), 'var(--blood)');
          }
        },
      }, sold ? t('shop.sold') : fmt(price, 0)),
      () => openModal({ title: itemName(item), body: itemDetail(item, null) }),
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
              state.lifetime.goldSpent += price;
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

/** Item base -> icon name. */
function iconFor(item: Item): string {
  return (item.base && ICONS[item.base]) || 'lootbox';
}

const ICONS: Record<string, string> = {
  sword: 'sword', axe: 'axe', mace: 'mace', dagger: 'dagger', spear: 'spear',
  bow: 'bow', staff: 'staff', shield: 'shield', orb: 'orb', tome: 'tome',
  helm: 'helm', chest: 'chest', gloves: 'gloves', boots: 'boots',
  ring: 'ring', amulet: 'amulet',
};
