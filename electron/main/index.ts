/**
 * Electron Main Process Entry Point
 *
 * Creates the BrowserWindow and registers IPC handlers that bridge
 * the existing Node.js audit engine to the React renderer.
 */

import { app, BrowserWindow, Menu, nativeImage, shell } from 'electron';
import { existsSync } from 'fs';
import { join } from 'path';
import { registerAuditHandlers } from './audit-bridge.js';
import { registerDbHandlers } from './db-bridge.js';
import { registerHtmlHandlers } from './html-bridge.js';
import { registerProjectHandlers } from './project-config.js';
import { registerPageHandlers } from './pages-bridge.js';
import { registerSiteViewHandlers } from './site-views-bridge.js';

import { menuTemplate } from './menu.js';
import { IPC_CHANNELS, type MenuCommand } from '../shared/ipc-types.js';

let mainWindow: BrowserWindow | null = null;

/**
 * The brand icon, for development runs only.
 *
 * A packaged build takes its icon from the app bundle that electron-builder
 * stamps from `electron/resources/icon.png`, and `electron/**` is excluded
 * from the shipped files — so this path exists only when running from source.
 * Without it `npm run electron:dev` shows the default Electron atom.
 */
function devBrandIcon(): Electron.NativeImage | undefined {
  const iconPath = join(__dirname, '../../electron/resources/icon.png');
  if (!existsSync(iconPath)) return undefined;
  const image = nativeImage.createFromPath(iconPath);
  return image.isEmpty() ? undefined : image;
}

/** Opens a web page in the reader's own browser, which has an address bar and their sign-ins; a mail or phone link in the app for it */
function openLink(url: string): void {
  if (/^(?:https?:\/\/|mailto:|tel:)/i.test(url)) void shell.openExternal(url);
}

/** The window carries out a menu command. With every window closed, New Audit opens one on the form. */
function sendCommand(command: MenuCommand): void {
  if (mainWindow) mainWindow.webContents.send(IPC_CHANNELS.MENU_COMMAND, command);
  else if (command === 'new-audit' || command === 'history') createWindow(command === 'new-audit' ? '/run' : '/');
}

function createWindow(route = '/'): void {
  const devIcon = devBrandIcon();

  mainWindow = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 900,
    minHeight: 600,
    title: 'SEOmator',
    // Windows and Linux read the window icon at runtime; macOS uses the bundle.
    ...(devIcon && { icon: devIcon }),
    // macOS places the window controls itself. A fixed trafficLightPosition
    // assumed the 12pt buttons of macOS 15 and earlier; macOS 26 and later
    // draw 14pt buttons, and moving them by hand left them out of round.
    titleBarStyle: 'hiddenInset',
    webPreferences: {
      preload: join(__dirname, '../preload/index.mjs'),
      contextIsolation: true,
      nodeIntegration: false,
      // The preload is an ES module (index.mjs, from the package's
      // "type": "module"), and Electron runs those only outside the sandbox
      sandbox: false,
    },
  });

  // In dev, load the Vite dev server; in production, load the built files
  if (process.env.ELECTRON_RENDERER_URL) {
    mainWindow.loadURL(`${process.env.ELECTRON_RENDERER_URL}#${route}`);
    mainWindow.webContents.openDevTools();
  } else {
    mainWindow.loadFile(join(__dirname, '../renderer/index.html'), { hash: route });
  }

  // A link to an audited page opened a second, bare Electron window on that site
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    openLink(url);
    return { action: 'deny' };
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

// Register IPC handlers before window creation
app.whenReady().then(() => {
  // macOS shows the Dock icon from the bundle once packaged; in a source run
  // there is no bundle, so set it explicitly.
  const devIcon = devBrandIcon();
  if (devIcon && app.dock) app.dock.setIcon(devIcon);

  registerAuditHandlers(() => mainWindow);
  registerDbHandlers();
  registerProjectHandlers();
  registerHtmlHandlers();
  registerPageHandlers();
  registerSiteViewHandlers();

  Menu.setApplicationMenu(Menu.buildFromTemplate(menuTemplate({ mac: process.platform === 'darwin', command: sendCommand, openLink })));
  createWindow();

  app.on('activate', () => {
    // Not getAllWindows(): a running audit's hidden render windows count there,
    // and the Dock icon would open nothing until the audit ended
    if (mainWindow === null) {
      createWindow();
    }
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
