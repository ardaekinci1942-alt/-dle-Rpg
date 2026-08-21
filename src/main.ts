/**
 * Entry point.
 *
 * Loads the save, shows the title screen, and wires the lifecycle events that
 * a game running on a phone actually needs: a save on the way to the
 * background (a backgrounded webview may never get another frame), and a
 * catch-up on the way back.
 */

import './ui/styles.css';

import { Game } from './game/game';
import { detectLanguage, setLanguage } from './i18n';
import { preloadCore } from './render/assets';
import { App, queueStoryBeat, showOfflineReport } from './ui/app';
import { showTitle } from './ui/screens/title';
import type { Language } from './game/state';

async function boot(): Promise<void> {
  const root = document.getElementById('app');
  if (!root) throw new Error('#app missing');

  const { game, isNew } = await Game.load();
  if (isNew) {
    const detected = detectLanguage();
    game.state.settings.lang = detected;
    setLanguage(detected);
  }

  await preloadCore();

  let app: App | null = null;

  const mount = () => {
    if (app) {
      app.refreshLanguage();
      return;
    }
    app = new App(game, () => {
      // A reset or an imported save invalidates every panel at once.
      app?.refreshLanguage();
      app?.select('battle');
    });
    root.replaceChildren(app.el);
    // Screens measure themselves on show, so the first selection has to happen
    // after the shell is in the document.
    app.select('battle');
  };

  const begin = (report: ReturnType<Game['catchUp']>) => {
    mount();
    game.start();

    // The prologue comes before the offline summary: a returning player should
    // be told what the run is about before being told how it went.
    const beat = game.pendingBeat();
    const summary = () => {
      if (report && (report.kills > 0 || report.gold > 0)) showOfflineReport(report);
    };
    if (beat) {
      game.markBeatSeen(beat);
      queueStoryBeat(beat, summary);
    } else {
      summary();
    }
  };

  game.emitter.on('story', (beat) => queueStoryBeat(beat));

  showTitle(isNew ? null : game.state, {
    onContinue: () => begin(game.catchUp()),
    onNewGame: (lang: Language) => {
      void game.reset(lang).then(() => begin(null));
    },
    onLanguage: (lang: Language) => {
      game.state.settings.lang = lang;
      setLanguage(lang);
      app?.refreshLanguage();
    },
  });

  // -- lifecycle ---------------------------------------------------------
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      // Last chance to persist: a backgrounded mobile webview is not
      // guaranteed another frame, or another event of any kind.
      game.stop();
      void game.save();
    } else {
      const report = game.catchUp();
      game.start();
      if (report && report.kills > 0) showOfflineReport(report);
    }
  });

  window.addEventListener('pagehide', () => { void game.save(); });
  window.addEventListener('beforeunload', () => { void game.save(); });
}

void boot().catch((error: unknown) => {
  console.error('[boot]', error);
  const root = document.getElementById('app');
  if (root) {
    root.textContent = 'Failed to start. See the console for details.';
  }
});
