/**
 * Electron shell - the desktop and Steam build.
 *
 * CommonJS on purpose: Electron's main process still loads .cjs most reliably
 * across versions, and this file has no business being part of the Vite graph.
 *
 * The window is deliberately conservative about what it exposes to the page:
 * no Node integration, context isolation on, and navigation to anything other
 * than the bundled app is refused. The game is offline and self-contained, so
 * there is no reason for the renderer to reach the network or the filesystem.
 */

const { app, BrowserWindow, shell } = require('electron');
const path = require('node:path');

const DEV_URL = process.env.VITE_DEV_SERVER_URL;
const isDev = !!DEV_URL;

/** Single instance: a second launch focuses the existing window. */
if (!app.requestSingleInstanceLock()) {
  app.quit();
  process.exit(0);
}

let mainWindow = null;

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 780,
    minWidth: 420,
    minHeight: 560,
    backgroundColor: '#0b0813',
    title: 'Aether Idle',
    icon: path.join(__dirname, '..', 'public', 'icon-512.png'),
    // Painting only once the first frame is ready avoids the white flash that
    // an unstyled window shows before the CSS lands.
    show: false,
    autoHideMenuBar: true,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      preload: path.join(__dirname, 'preload.cjs'),
      backgroundThrottling: false,
    },
  });

  mainWindow.once('ready-to-show', () => mainWindow.show());

  if (isDev) {
    mainWindow.loadURL(DEV_URL);
  } else {
    mainWindow.loadFile(path.join(__dirname, '..', 'dist', 'index.html'));
  }

  // Any link that wants a new window opens in the user's browser instead.
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//.test(url)) void shell.openExternal(url);
    return { action: 'deny' };
  });

  mainWindow.webContents.on('will-navigate', (event, url) => {
    const target = new URL(url);
    const allowed = isDev ? new URL(DEV_URL).origin : 'file://';
    if (!url.startsWith(allowed) && target.origin !== allowed) event.preventDefault();
  });

  mainWindow.on('closed', () => { mainWindow = null; });
}

app.on('second-instance', () => {
  if (!mainWindow) return;
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.focus();
});

app.whenReady().then(createWindow);

app.on('window-all-closed', () => {
  // macOS convention is to keep the app alive with no windows; everywhere else
  // closing the window means quitting.
  if (process.platform !== 'darwin') app.quit();
});

app.on('activate', () => {
  if (BrowserWindow.getAllWindows().length === 0) createWindow();
});
