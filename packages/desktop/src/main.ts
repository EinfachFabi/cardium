import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { app, BrowserWindow, dialog, shell } from 'electron';
import { buildCardiumServer, type CardiumServer } from '@cardium/backend';

let cardiumServer: CardiumServer | null = null;
let mainWindow: BrowserWindow | null = null;

// Ensure only a single instance accesses the local SQLite database
const gotSingleInstanceLock = app.requestSingleInstanceLock();
if (!gotSingleInstanceLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });
}

function resolveFrontendDir(): string {
  const packagedPath = join(process.resourcesPath, 'frontend');
  if (app.isPackaged && existsSync(packagedPath)) {
    return packagedPath;
  }
  return resolve(app.getAppPath(), '../frontend/dist');
}

function resolveWindowIcon(): string | undefined {
  const packagedIcon = join(process.resourcesPath, 'icon.png');
  if (existsSync(packagedIcon)) {
    return packagedIcon;
  }
  const devIcon = resolve(app.getAppPath(), 'build-resources/icon.png');
  if (existsSync(devIcon)) {
    return devIcon;
  }
  return undefined;
}

async function startLocalBackend(): Promise<string> {
  const userDataDir = app.getPath('userData');
  const dbPath = process.env.CARDIUM_DB_PATH ?? join(userDataDir, 'cardium.db');
  const staticDir = resolveFrontendDir();

  cardiumServer = await buildCardiumServer({
    dbPath,
    staticDir,
    enableBackgroundSync: true,
    logger: false,
  });

  const address = await cardiumServer.app.listen({
    host: '127.0.0.1',
    port: 0,
  });

  return address;
}

async function createMainWindow(serverUrl: string): Promise<void> {
  const preloadPath = join(app.getAppPath(), 'dist', 'preload.cjs');
  const iconPath = resolveWindowIcon();

  mainWindow = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 900,
    minHeight: 600,
    title: 'Cardium Address Book',
    icon: iconPath,
    autoHideMenuBar: true,
    webPreferences: {
      preload: preloadPath,
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('tel:') || url.startsWith('mailto:')) {
      void shell.openExternal(url);
    }
    return { action: 'deny' };
  });

  await mainWindow.loadURL(serverUrl);

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

if (gotSingleInstanceLock) {
  app.whenReady().then(async () => {
    try {
      const serverUrl = await startLocalBackend();
      await createMainWindow(serverUrl);

      app.on('activate', () => {
        if (BrowserWindow.getAllWindows().length === 0) {
          void createMainWindow(serverUrl);
        }
      });
    } catch (err) {
      const message = err instanceof Error ? err.stack || err.message : String(err);
      console.error('Failed to start Cardium Desktop:', message);
      dialog.showErrorBox('Cardium Address Book — Startup Error', message);
      app.quit();
    }
  });
}

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});

app.on('before-quit', () => {
  if (cardiumServer) {
    const srv = cardiumServer;
    cardiumServer = null;
    void srv.close();
  }
});
