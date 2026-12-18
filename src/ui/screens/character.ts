/** The hero sheet: equipment doll, derived stats and lifetime totals. */

import { fmt, fmtDuration, pct } from '../../core/format';
import { EQUIP_SLOTS, type EquipSlot, SET_BY_ID } from '../../data/items';
import { STAT_META } from '../../data/stats';
import { activeSets, xpToNext } from '../../game/character';
import type { Game } from '../../game/game';
import { itemName } from '../../game/naming';
import { t, tKey } from '../../i18n';
import { bar, h, replace } from '../dom';
import { itemCell, itemDetail, openModal, statGrid, statRow } from '../components';

export class CharacterScreen {
  readonly el: HTMLElement;
  private body: HTMLElement;
  private game: Game;

  constructor(game: Game) {
    this.game = game;
    this.body = h('div', { class: 'scroll' });
    this.el = h('div', { class: 'screen' }, this.body);
    game.emitter.on('changed', () => this.update());
  }

  onShow(): void {
    this.update();
  }

  update(): void {
    if (!this.el.classList.contains('active')) return;
    const state = this.game.state;
    const d = this.game.sim.derived;
    const hero = state.hero;

    const need = xpToNext(hero.level);
    const dps = d.attack * (1 + d.critChance * (d.critDamage - 1)) / d.attackInterval;

    replace(this.body,
      // -- header ---------------------------------------------------------
      h('div', { class: 'panel' },
        h('div', { style: 'display:flex;align-items:center;gap:12px' },
          h('div', { class: 'topbar' , style: 'padding:0;border:none;background:none'},
            h('div', { class: 'hero-level' }, String(hero.level))),
          h('div', { style: 'flex:1 1 auto;min-width:0' },
            h('h2', {}, hero.name),
            h('div', { class: 'tiny faint' }, `${t('hero.power')} ${fmt(d.power, 0)}`),
            d.build
              ? h('div', { class: `build-tag build-${d.build}`, style: 'margin-top:4px' },
                  tKey(`build.${d.build}`))
              : h('div', { class: 'tiny faint', style: 'margin-top:4px' }, t('build.none')),
          ),
        ),
        h('div', { style: 'margin-top:10px' },
          bar(Number.isFinite(need) ? hero.xp / need : 1, 'xp',
            Number.isFinite(need) ? `${fmt(hero.xp, 0)} / ${fmt(need, 0)}` : '—'),
        ),
      ),

      // -- equipment ------------------------------------------------------
      h('div', { class: 'panel' },
        h('div', { class: 'panel-title' }, t('hero.equipment')),
        h('div', { class: 'gear-strip' },
          ...EQUIP_SLOTS.map((slot) => this.slotCell(slot)),
        ),
      ),

      // -- combat ---------------------------------------------------------
      d.build
        ? h('div', { class: 'panel tight' },
            h('div', { class: 'tiny dim' }, tKey(`build.${d.build}.desc`)))
        : null,

      this.setPanel(),

      h('div', { class: 'panel' },
        h('div', { class: 'panel-title' }, t('hero.offence')),
        statGrid(
          statRow(t('hero.dps'), fmt(dps, 0)),
          statRow(tKey('stat.attack'), fmt(d.attack, 0)),
          statRow(tKey('stat.spellPower'), fmt(d.spellPower, 0)),
          statRow(tKey('stat.attackSpeed'), `${d.attacksPerSecond.toFixed(2)}/s`),
          statRow(tKey('stat.critChance'), pct(d.critChance)),
          statRow(tKey('stat.critDamage'), pct(d.critDamage)),
          statRow(tKey('stat.lifesteal'), pct(d.lifesteal)),
          statRow(tKey('stat.doubleStrike'), pct(d.doubleStrike)),
          statRow(tKey('stat.armorPen'), pct(d.armorPen)),
          d.executeThreshold > 0 ? statRow(tKey('stat.executeThreshold'), pct(d.executeThreshold)) : null,
          d.bossDamage > 0 ? statRow(tKey('stat.bossDamage'), pct(d.bossDamage)) : null,
        ),
      ),

      d.elementalTotal > 0 || d.skillPower > 0 || d.cooldownReduction > 0
        ? h('div', { class: 'panel' },
            h('div', { class: 'panel-title' }, t('hero.elemental')),
            statGrid(
              d.fireDamage > 0 ? statRow(tKey('stat.fireDamage'), fmt(d.fireDamage, 0)) : null,
              d.coldDamage > 0 ? statRow(tKey('stat.coldDamage'), fmt(d.coldDamage, 0)) : null,
              d.lightningDamage > 0
                ? statRow(tKey('stat.lightningDamage'), fmt(d.lightningDamage, 0)) : null,
              d.skillPower > 0 ? statRow(tKey('stat.skillPower'), pct(d.skillPower)) : null,
              d.cooldownReduction > 0
                ? statRow(tKey('stat.cooldownReduction'), pct(d.cooldownReduction)) : null,
            ),
          )
        : null,

      h('div', { class: 'panel' },
        h('div', { class: 'panel-title' }, t('hero.defence')),
        statGrid(
          statRow(tKey('stat.maxHp'), fmt(d.maxHp, 0)),
          statRow(tKey('stat.armor'), fmt(d.armor, 0)),
          statRow(tKey('stat.hpRegen'), `${fmt(d.hpRegen, 1)}/s`),
          statRow(tKey('stat.dodge'), pct(d.dodge)),
          statRow(tKey('stat.blockChance'), pct(d.blockChance)),
          statRow(tKey('stat.damageReduction'), pct(d.damageReduction)),
          d.thorns > 0 ? statRow(tKey('stat.thorns'), fmt(d.thorns, 0)) : null,
        ),
      ),

      h('div', { class: 'panel' },
        h('div', { class: 'panel-title' }, t('hero.attributes')),
        statGrid(
          ...(['strength', 'agility', 'vitality', 'intellect'] as const).map((key) =>
            statRow(tKey(STAT_META[key].label), fmt(d.raw[key], 0))),
        ),
      ),

      h('div', { class: 'panel' },
        h('div', { class: 'panel-title' }, t('hero.rewards')),
        statGrid(
          statRow(tKey('stat.goldFind'), pct(d.goldFind)),
          statRow(tKey('stat.magicFind'), pct(d.magicFind)),
          statRow(tKey('stat.xpGain'), pct(d.xpGain)),
        ),
      ),

      // -- lifetime -------------------------------------------------------
      h('div', { class: 'panel' },
        h('div', { class: 'panel-title' }, t('hero.lifetime')),
        statGrid(
          statRow(t('hero.totalKills'), fmt(state.progress.totalKills, 0)),
          statRow(t('hero.bossKills'), fmt(state.progress.bossKills, 0)),
          statRow(t('hero.itemsFound'), fmt(state.lifetime.itemsFound, 0)),
          statRow(t('hero.deaths'), fmt(state.lifetime.deaths, 0)),
          statRow(t('hero.playtime'), fmtDuration(state.playtimeMs)),
          state.ascension.count > 0
            ? statRow(t('ascend.title'), t('ascend.count', { count: state.ascension.count }))
            : null,
        ),
      ),
    );
  }

  /** Worn set pieces and which of their tiers are live. */
  private setPanel(): HTMLElement | null {
    const sets = activeSets(this.game.state.equipment);
    if (!sets.length) return null;

    return h('div', { class: 'panel' },
      h('div', { class: 'panel-title' }, t('hero.sets')),
      ...sets.map((entry) => {
        const def = SET_BY_ID[entry.setId];
        if (!def) return h('span', {});
        return h('div', { style: 'margin-bottom:8px' },
          h('div', { class: 'row', style: 'border:none;padding:2px 0' },
            h('span', { class: 'label text-uncommon' }, tKey(def.label)),
            h('span', { class: 'value num' },
              t('set.pieces', { worn: entry.pieces, total: def.tiers[def.tiers.length - 1].pieces })),
          ),
          ...def.tiers.map((tier) =>
            h('div', {
              class: 'tiny set-tier',
              style: entry.pieces >= tier.pieces ? 'color:var(--uncommon)' : 'opacity:0.45',
            },
              h('span', {}, t('set.bonus', { pieces: tier.pieces })),
              h('span', {}, Object.entries(tier.stats)
                .filter(([, v]) => v)
                .map(([key, value]) =>
                  `${tKey(STAT_META[key as keyof typeof STAT_META].label)} ${
                    STAT_META[key as keyof typeof STAT_META].format === 'percent'
                      ? `+${pct(value as number)}` : `+${value}`}`)
                .join(', ')),
            )),
        );
      }),
    );
  }

  /**
   * One worn slot, drawn exactly as the home screen draws it.
   *
   * This grid used to be its own three-column `doll` with 100%-wide tiles and
   * the word "empty" printed inside each one: the same nine slots as the home
   * strip, at twice the size, on the longest screen in the game - 450px of a
   * phone to show one sword and one boot. The tile is already outlined and the
   * slot is already named under it, so the placeholder said nothing the cell
   * did not.
   */
  private slotCell(slot: EquipSlot): HTMLElement {
    const item = this.game.state.equipment[slot];
    return h('div', { class: 'gear-cell' },
      itemCell(item, { onClick: () => item && this.openItem(slot, item.uid) }),
      h('span', { class: 'slot-name' }, tKey(`slot.${slot}`)),
    );
  }

  private openItem(slot: EquipSlot, uid: string): void {
    const state = this.game.state;
    const item = state.equipment[slot];
    if (!item || item.uid !== uid) return;

    const close = openModal({
      title: itemName(item),
      body: itemDetail(item, null),
      actions: [
        h('button', {
          class: 'btn ghost',
          onclick: () => {
            state.equipment[slot] = null;
            state.inventory.push(item);
            this.game.touch();
            this.update();
            close();
          },
        }, t('hero.unequip')),
      ],
    });
  }
}
