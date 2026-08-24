/**
 * Preload bridge.
 *
 * The game is a self-contained web app and needs nothing from Node, so this
 * exposes only what the page cannot determine on its own: that it is running
 * inside the desktop shell, and on which platform. Keeping the surface this
 * small is the point - anything added here is reachable from the renderer.
 */

const { contextBridge } = require('electron');

contextBridge.exposeInMainWorld('desktop', {
  isDesktop: true,
  platform: process.platform,
});
