/**
 * The title screen.
 *
 * Shown before the simulation is handed to the player: it is where a returning
 * player picks up their run and a new one chooses a language. It sits above
 * everything else and removes itself once a choice is made.
 */

import { fmtDuration } from '../../core/format';
import type { GameState, Language } from '../../game/state';
import { LANGUAGE_NAMES, getLanguage, setLanguage, t } from '../../i18n';
import { assetUrl } from '../../render/assets';
import { h, pixelImg } from '../dom';
import { confirmModal } from '../components';

export interface TitleActions {
  onContinue: () => void;
  onNewGame: (lang: Language) => void;
  onLanguage: (lang: Language) => void;
}

export function showTitle(state: GameState | null, actions: TitleActions): HTMLElement {
  const hasSave = !!state && (state.hero.level > 1 || state.progress.totalKills > 0);
  // Track whatever is actually active rather than assuming a default: on a
  // fresh install the language has already been picked from the browser, and
  // showing a different one as selected is a lie the player will act on.
  let lang: Language = state?.settings.lang ?? getLanguage();

  const root = h('div', { class: 'title-screen' });

  const render = () => {
    root.replaceChildren(
      pixelImg(assetUrl('ui/emblem.png'), '', 'emblem'),
      h('div', {},
        h('h1', {}, t('app.title')),
        h('div', { class: 'subtitle' }, t('app.subtitle')),
      ),
      h('p', { class: 'tagline' }, t('app.tagline')),

      h('div', { class: 'actions' },
        hasSave
          ? h('button', {
              class: 'btn primary block',
              onclick: () => { root.remove(); actions.onContinue(); },
            }, `${t('title.continue')} · ${t('title.level', { level: state!.hero.level })}`)
          : null,

        h('button', {
          class: `btn block ${hasSave ? '' : 'primary'}`,
          onclick: () => {
            if (hasSave) {
              confirmModal(t('title.newGame'), t('title.abandonConfirm'), () => {
                root.remove();
                actions.onNewGame(lang);
              });
            } else {
              root.remove();
              actions.onNewGame(lang);
            }
          },
        }, t('title.newGame')),

        h('div', { class: 'chips', style: 'justify-content:center;margin-top:6px' },
          ...(Object.keys(LANGUAGE_NAMES) as Language[]).map((code) =>
            h('button', {
              class: `chip ${lang === code ? 'active' : ''}`,
              onclick: () => {
                lang = code;
                setLanguage(code);
                actions.onLanguage(code);
                render();
              },
            }, LANGUAGE_NAMES[code])),
        ),
      ),

      hasSave && state
        ? h('div', { class: 'foot faint' },
            t('title.lastPlayed', { when: fmtDuration(Date.now() - state.lastSeen) }))
        : h('div', { class: 'foot faint' }, t('title.version') + ' 0.1.0'),
    );
  };

  render();
  document.body.appendChild(root);
  return root;
}
