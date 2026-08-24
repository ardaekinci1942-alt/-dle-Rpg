/**
 * Capacitor - the iOS and Android builds.
 *
 * The same `dist/` bundle the desktop shell loads is what ships inside the
 * native app; there is no mobile-specific build of the game. `Preferences` is
 * the only plugin the game needs, and `src/core/storage.ts` picks it up
 * automatically when it detects a native platform, because iOS will evict a
 * WKWebView's localStorage under storage pressure.
 */

import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.aetheridle.game',
  appName: 'Aether Idle',
  webDir: 'dist',

  // The game paints its own background and honours safe-area insets in CSS, so
  // it wants the full screen rather than a webview inset below the status bar.
  ios: {
    contentInset: 'never',
    backgroundColor: '#0b0813',
    // The battle stage is a canvas; letting the webview bounce past its edges
    // makes the whole scene wobble on every touch.
    scrollEnabled: false,
  },
  android: {
    backgroundColor: '#0b0813',
    allowMixedContent: false,
    webContentsDebuggingEnabled: false,
  },

  plugins: {
    SplashScreen: {
      launchAutoHide: false,      // hidden by the game once assets are loaded
      backgroundColor: '#0b0813',
      androidScaleType: 'CENTER_CROP',
      showSpinner: false,
    },
    StatusBar: {
      style: 'DARK',
      backgroundColor: '#0b0813',
      overlaysWebView: true,
    },
  },
};

export default config;
