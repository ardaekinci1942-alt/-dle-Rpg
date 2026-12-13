/** Settings, ascension and save management. */

import { fmt } from '../../core/format';
import { RARITIES, type Rarity } from '../../data/items';
import { ASCENSION_BONUSES } from '../../game/character';
import { ASCEND_ZONE, ascend, ascensionReward, canAscend, spendAether } from '../../game/ascension';
import type { Game } from '../../game/game';
import type { Language } from '../../game/state';
import { LANGUAGE_NAMES, setLanguage, t, tKey } from '../../i18n';
import { h, pixelImg, replace } from '../dom';
import { confirmModal, iconUrl, openModal, toast, zoneTitle} from '../components';

const VERSION = '0.1.0';

export class SettingsScreen {
  readonly el: HTMLElement;
  private body: HTMLElement;
  private game: Game;
  private onRestart: () => void;

  constructor(game: Game, onRestart: () => void) {
    this.game = game;
    this.onRestart = onRestart;
    this.body = h('div', { class: 'scroll' });
    this.el = h('div', { class: 'screen' }, this.body);
    game.emitter.on('changed', () => this.update());
  }

  onShow(): void {
    this.update();
  }

  private toggle(label: string, value: boolean, onChange: (next: boolean) => void): HTMLElement {
    const sw = h('button', { class: `switch ${value ? 'on' : ''}`, 'aria-pressed': String(value) });
    sw.addEventListener('click', () => {
      onChange(!value);
      this.game.touch();
      this.update();
    });
    return h('div', { class: 'row' }, h('span', { class: 'label' }, label), sw);
  }

  update(): void {
    if (!this.el.classList.contains('active')) return;
    const state = this.game.state;
    const s = state.settings;
    const reward = ascensionReward(state);

    replace(this.body,
      // -- ascension ------------------------------------------------------
      h('div', { class: 'panel' },
        h('div', { class: 'panel-title' },
          h('span', {}, t('ascend.title')),
          h('span', { class: 'num' }, t('ascend.points', { points: state.ascension.points })),
        ),
        h('p', { class: 'small dim' }, t('ascend.intro')),
        ...Object.entries(ASCENSION_BONUSES).map(([id, def]) =>
          h('div', { class: 'item-row', style: 'margin-top:7px' },
            h('div', { class: 'item-cell cell rarity-epic' }, pixelImg(iconUrl(def.icon), '')),
            h('div', { class: 'body' },
              h('div', { class: 'name' }, tKey(def.label)),
              h('div', { class: 'tiny faint' }, `${state.ascension.bonuses[id] ?? 0} ×`),
            ),
            h('div', { class: 'side' },
              h('button', {
                class: 'btn small',
                disabled: state.ascension.points < 1,
                onclick: () => {
                  if (spendAether(state, id).ok) {
                    this.game.touch();
                    this.update();
                  }
                },
              }, '+1'),
            ),
          )),
        h('button', {
          class: 'btn block',
          style: 'margin-top:10px',
          disabled: !canAscend(state),
          onclick: () => this.doAscend(reward),
        }, canAscend(state)
          ? `${t('ascend.confirm')} · ${t('ascend.reward', { points: reward })}`
          : t('ascend.locked', { zone: zoneTitle(ASCEND_ZONE.id) })),
      ),

      // -- automation -----------------------------------------------------
      h('div', { class: 'panel' },
        h('div', { class: 'panel-title' }, t('nav.settings')),
        this.toggle(t('settings.autoEquip'), s.autoEquip, (v) => { s.autoEquip = v; }),
        this.toggle(t('settings.autoTravel'), s.autoTravel, (v) => { s.autoTravel = v; }),
        h('div', { class: 'row', style: 'flex-direction:column;align-items:stretch;gap:7px' },
          h('span', { class: 'label' }, t('settings.autoSell')),
          h('div', { class: 'chips' },
            h('button', {
              class: `chip ${s.autoSell === null ? 'active' : ''}`,
              onclick: () => { s.autoSell = null; this.game.touch(); this.update(); },
            }, t('settings.autoSellOff')),
            ...RARITIES.slice(0, 4).map((rarity: Rarity) =>
              h('button', {
                class: `chip ${s.autoSell === rarity ? 'active' : ''} text-${rarity}`,
                onclick: () => { s.autoSell = rarity; this.game.touch(); this.update(); },
              }, tKey(`rarity.${rarity}`))),
          ),
        ),
      ),

      // -- presentation ---------------------------------------------------
      h('div', { class: 'panel' },
        h('div', { class: 'row', style: 'flex-direction:column;align-items:stretch;gap:7px' },
          h('span', { class: 'label' }, t('settings.language')),
          h('div', { class: 'chips' },
            ...(Object.keys(LANGUAGE_NAMES) as Language[]).map((lang) =>
              h('button', {
                class: `chip ${s.lang === lang ? 'active' : ''}`,
                onclick: () => {
                  s.lang = lang;
                  setLanguage(lang);
                  this.game.touch();
                  this.update();
                },
              }, LANGUAGE_NAMES[lang])),
          ),
        ),
        this.toggle(t('settings.damageNumbers'), s.showDamageNumbers, (v) => { s.showDamageNumbers = v; }),
        this.toggle(t('settings.rewardText'), s.showRewardText, (v) => { s.showRewardText = v; }),
        this.toggle(t('settings.reducedMotion'), s.reducedMotion, (v) => { s.reducedMotion = v; }),
        this.toggle(t('settings.powerSaver'), s.powerSaver, (v) => { s.powerSaver = v; }),
        this.toggle(t('settings.sfx'), s.sfx, (v) => { s.sfx = v; }),
        this.toggle(t('settings.music'), s.music, (v) => { s.music = v; }),
        // The one switch that brings the developer drawer back after its close
        // button has put it away.
        this.toggle(t('settings.devMode'), s.devMode, (v) => { s.devMode = v; }),
      ),

      // -- save data ------------------------------------------------------
      h('div', { class: 'panel' },
        h('div', { class: 'panel-title' }, t('settings.data')),
        h('div', { class: 'btn-row stretch' },
          h('button', {
            class: 'btn small',
            onclick: () => { void this.game.save().then(() => toast(t('settings.saved'), 'var(--heal)')); },
          }, t('settings.save')),
          h('button', { class: 'btn small', onclick: () => this.exportSave() }, t('settings.export')),
          h('button', { class: 'btn small', onclick: () => this.importSave() }, t('settings.import')),
        ),
        h('button', {
          class: 'btn danger block',
          style: 'margin-top:9px',
          onclick: () => confirmModal(t('title.abandon'), t('title.abandonConfirm'), () => {
            void this.game.reset(s.lang).then(() => this.onRestart());
          }),
        }, t('title.abandon')),
        h('div', { class: 'tiny faint center', style: 'margin-top:10px' },
          `${t('title.version')} ${VERSION} · ${fmt(state.lifetime.itemsFound, 0)} ${t('hero.itemsFound').toLowerCase()}`),
      ),
    );
  }

  private doAscend(reward: number): void {
    confirmModal(t('ascend.title'), `${t('ascend.warning')} ${t('ascend.reward', { points: reward })}`, () => {
      const gained = ascend(this.game.state);
      this.game.touch();
      this.update();
      toast(t('ascend.points', { points: gained }), 'var(--arcane)');
    });
  }

  private exportSave(): void {
    const code = this.game.exportSave();
    const field = h('textarea', {
      class: 'panel tight',
      style: 'width:100%;min-height:130px;font-family:var(--font-mono);font-size:11px;color:var(--text-dim);resize:vertical',
      readonly: 'true',
    });
    field.value = code;
    openModal({
      title: t('settings.export'),
      body: field,
      actions: [
        h('button', {
          class: 'btn primary',
          onclick: () => {
            field.select();
            // Clipboard access is unavailable in some webviews; selecting the
            // text means the player can always copy it by hand.
            void navigator.clipboard?.writeText(code).catch(() => undefined);
            toast(t('settings.saved'), 'var(--heal)');
          },
        }, t('settings.export')),
      ],
    });
  }

  private importSave(): void {
    const field = h('textarea', {
      class: 'panel tight',
      style: 'width:100%;min-height:130px;font-family:var(--font-mono);font-size:11px;resize:vertical',
      placeholder: t('settings.importPrompt'),
    });
    const close = openModal({
      title: t('settings.import'),
      body: field,
      actions: [
        h('button', {
          class: 'btn primary',
          onclick: () => {
            void this.game.importSave(field.value).then((ok) => {
              toast(ok ? t('settings.importOk') : t('settings.importBad'),
                ok ? 'var(--heal)' : 'var(--blood)');
              if (ok) {
                close();
                this.onRestart();
              }
            });
          },
        }, t('settings.import')),
      ],
    });
  }
}
