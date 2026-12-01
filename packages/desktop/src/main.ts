import { spawn } from 'node:child_process';
import { chmodSync, createWriteStream, existsSync, renameSync, unlinkSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { app, BrowserWindow, dialog, ipcMain, powerMonitor, shell } from 'electron';
import { buildCardiumServer, type CardiumServer } from '@cardium/backend';
import type { ReleaseAsset } from '@cardium/shared';

let cardiumServer: CardiumServer | null = null;
let splashWindow: BrowserWindow | null = null;
let mainWindow: BrowserWindow | null = null;

if (process.platform === 'win32') {
  app.setAppUserModelId('io.cardium.addressbook');
}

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
  const iconFile = process.platform === 'win32' ? 'icon.ico' : 'icon.png';
  const packagedIcon = join(process.resourcesPath, iconFile);
  if (existsSync(packagedIcon)) return packagedIcon;
  const devIcon = resolve(app.getAppPath(), 'build-resources', iconFile);
  return existsSync(devIcon) ? devIcon : undefined;
}

const SPLASH_HTML = `<!doctype html>
<html>
<head>
<meta charset="utf-8" />
<style>
  html, body {
    margin: 0; padding: 0; height: 100%; overflow: hidden;
    background: #1c1c1c; color: #dcdcdc;
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Ubuntu, sans-serif;
    display: flex; align-items: center; justify-content: center;
    user-select: none;
  }
  .box {
    width: 280px; display: flex; flex-direction: column; align-items: center; gap: 13px;
    padding: 20px; border: 1px solid #3a3a3a; border-radius: 10px; background: #252525;
  }
  .logo {
    width: 40px; height: 40px; border-radius: 9px; background: #5e9ce0;
    display: flex; align-items: center; justify-content: center; color: #fff;
  }
  .title { font-size: 14px; font-weight: 600; }
  .track {
    width: 100%; height: 5px; border-radius: 999px; background: #3a3a3a; overflow: hidden;
  }
  .bar {
    height: 100%; width: 38%; border-radius: 999px; background: #5e9ce0;
    animation: slide 1.1s ease-in-out infinite;
  }
  .sub { font-size: 11px; color: #858585; }
  @keyframes slide {
    0% { transform: translateX(-100%); width: 35%; }
    50% { transform: translateX(85%); width: 55%; }
    100% { transform: translateX(290%); width: 35%; }
  }
</style>
</head>
<body>
  <div class="box">
    <div class="logo">
      <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
        <path d="M4 19.5v-15A2.5 2.5 0 0 1 6.5 2H19a1 1 0 0 1 1 1v18a1 1 0 0 1-1 1H6.5a1 1 0 0 1 0-5H20"/>
        <circle cx="12" cy="8" r="2"/>
        <path d="M15 13a3 3 0 1 0-6 0"/>
      </svg>
    </div>
    <div class="title">Cardium Address Book</div>
    <div class="track"><div class="bar"></div></div>
    <div class="sub">Starting local database…</div>
  </div>
</body>
</html>`;

function createSplashWindow(): BrowserWindow {
  const win = new BrowserWindow({
    width: 340,
    height: 196,
    frame: false,
    resizable: false,
    movable: false,
    center: true,
    alwaysOnTop: true,
    skipTaskbar: true,
    backgroundColor: '#1c1c1c',
    icon: resolveWindowIcon(),
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  void win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(SPLASH_HTML)}`);
  return win;
}

async function startLocalBackend(): Promise<string> {
  const userDataDir = app.getPath('userData');
  const dbPath = process.env.CARDIUM_DB_PATH ?? join(userDataDir, 'cardium.db');
  const staticDir = resolveFrontendDir();

  cardiumServer = await buildCardiumServer({
    dbPath,
    staticDir,
    runtime: 'desktop',
    enableBackgroundSync: true,
    logger: false,
  });

  return cardiumServer.app.listen({ host: '127.0.0.1', port: 0 });
}

async function createMainWindow(serverUrl: string): Promise<void> {
  const preloadPath = join(app.getAppPath(), 'dist', 'preload.cjs');

  mainWindow = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 900,
    minHeight: 600,
    show: false,
    title: 'Cardium Address Book',
    backgroundColor: '#252525',
    icon: resolveWindowIcon(),
    autoHideMenuBar: true,
    webPreferences: {
      preload: preloadPath,
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  // Bypass Windows WinINET/WPAD system proxies for the local 127.0.0.1 backend session.
  // Outgoing sync and update requests run in Node (undici/fetch) using explicit proxy settings.
  await mainWindow.webContents.session.setProxy({ mode: 'direct' });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('tel:') || url.startsWith('mailto:') || url.startsWith('https://') || url.startsWith('http://')) {
      void shell.openExternal(url);
    }
    return { action: 'deny' };
  });

  let revealed = false;
  let fallbackTimer: ReturnType<typeof setTimeout> | null = null;
  const revealMainWindow = () => {
    if (revealed) return;
    revealed = true;
    if (fallbackTimer) {
      clearTimeout(fallbackTimer);
      fallbackTimer = null;
    }
    if (splashWindow && !splashWindow.isDestroyed()) {
      splashWindow.close();
      splashWindow = null;
    }
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.show();
      mainWindow.focus();
    }
  };

  mainWindow.once('ready-to-show', () => {
    setTimeout(revealMainWindow, 120);
  });

  mainWindow.webContents.once('did-finish-load', () => {
    setTimeout(revealMainWindow, 180);
  });

  let retriedLoad = false;
  mainWindow.webContents.on('did-fail-load', (_event, errorCode, _errorDescription, _validatedURL, isMainFrame) => {
    if (!isMainFrame || errorCode === -3) return;
    if (!retriedLoad && mainWindow && !mainWindow.isDestroyed()) {
      retriedLoad = true;
      setTimeout(() => {
        if (mainWindow && !mainWindow.isDestroyed()) {
          void mainWindow.loadURL(serverUrl).catch(() => revealMainWindow());
        }
      }, 250);
      return;
    }
    revealMainWindow();
  });

  fallbackTimer = setTimeout(revealMainWindow, 3_000);

  await mainWindow.loadURL(serverUrl);
  setTimeout(revealMainWindow, 200);

  mainWindow.on('closed', () => {
    if (fallbackTimer) {
      clearTimeout(fallbackTimer);
      fallbackTimer = null;
    }
    mainWindow = null;
  });
}

function selectReleaseAsset(assets: ReleaseAsset[]): ReleaseAsset | null {
  if (process.platform === 'win32') {
    if (process.env.PORTABLE_EXECUTABLE_FILE) {
      return (
        assets.find((a) => /portable.*\.exe$/i.test(a.name)) ??
        assets.find((a) => /\.exe$/i.test(a.name)) ??
        null
      );
    }
    return (
      assets.find((a) => /setup.*\.exe$/i.test(a.name)) ??
      assets.find((a) => /\.exe$/i.test(a.name)) ??
      null
    );
  }
  if (process.platform === 'linux') {
    return assets.find((a) => /\.AppImage$/i.test(a.name)) ?? null;
  }
  return null;
}

async function downloadFileWithProgress(
  url: string,
  destPath: string,
  onProgress: (percent: number) => void,
): Promise<void> {
  const res = await fetch(url, {
    headers: { 'User-Agent': 'cardium-address-book-updater' },
    redirect: 'follow',
  });
  if (!res.ok || !res.body) {
    throw new Error(`Download failed (HTTP ${res.status})`);
  }

  const total = Number(res.headers.get('content-length') ?? 0);
  const reader = res.body.getReader();
  const writer = createWriteStream(destPath);
  let downloaded = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        writer.write(Buffer.from(value));
        downloaded += value.byteLength;
        if (total > 0) {
          onProgress(Math.min(99, Math.round((downloaded / total) * 100)));
        }
      }
    }
    await new Promise<void>((resDone, rejDone) => {
      writer.end((err?: Error | null) => (err ? rejDone(err) : resDone()));
    });
  } catch (err) {
    writer.destroy();
    try {
      unlinkSync(destPath);
    } catch {
      // ignore cleanup error
    }
    throw err;
  }
}

function registerUpdateIpc(): void {
  ipcMain.handle('cardium:install-update', async (_event, rawAssets: ReleaseAsset[]) => {
    const assets = Array.isArray(rawAssets) ? rawAssets : [];
    const asset = selectReleaseAsset(assets);
    if (!asset) {
      return { ok: false, error: `No matching release package found for ${process.platform}.` };
    }

    const emit = (percent: number, stage: 'downloading' | 'installing') => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('cardium:update-progress', { percent, stage });
      }
    };

    try {
      if (process.platform === 'linux' && process.env.APPIMAGE) {
        const currentAppImage = process.env.APPIMAGE;
        const tempPath = `${currentAppImage}.update`;
        await downloadFileWithProgress(asset.download_url, tempPath, (p) => emit(p, 'downloading'));
        emit(100, 'installing');
        chmodSync(tempPath, 0o755);
        renameSync(tempPath, currentAppImage);
        if (cardiumServer) {
          const srv = cardiumServer;
          cardiumServer = null;
          await srv.syncService.flush(2_000).catch(() => undefined);
          await srv.close().catch(() => undefined);
        }
        app.relaunch({ execPath: currentAppImage });
        app.exit(0);
        return { ok: true };
      }

      if (process.platform === 'win32') {
        const destPath = join(app.getPath('temp'), asset.name);
        await downloadFileWithProgress(asset.download_url, destPath, (p) => emit(p, 'downloading'));
        emit(100, 'installing');
        if (cardiumServer) {
          const srv = cardiumServer;
          cardiumServer = null;
          await srv.syncService.flush(2_000).catch(() => undefined);
          await srv.close().catch(() => undefined);
        }
        const args = /setup/i.test(asset.name) ? ['/S', '--force-run'] : [];
        spawn(destPath, args, { detached: true, stdio: 'ignore' }).unref();
        setTimeout(() => app.exit(0), 200);
        return { ok: true };
      }

      // Fallback (e.g. unpacked Linux build): download to Downloads and reveal
      const downloadsDest = join(app.getPath('downloads'), asset.name);
      await downloadFileWithProgress(asset.download_url, downloadsDest, (p) => emit(p, 'downloading'));
      emit(100, 'installing');
      shell.showItemInFolder(downloadsDest);
      return { ok: true, revealedPath: downloadsDest };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  });
}

if (gotSingleInstanceLock) {
  app.whenReady().then(async () => {
    registerUpdateIpc();
    splashWindow = createSplashWindow();

    try {
      const serverUrl = await startLocalBackend();
      await createMainWindow(serverUrl);

      // Live sync: resync immediately after waking from sleep / unlocking the screen
      const resync = () => cardiumServer?.syncService.requestSync(0);
      powerMonitor.on('resume', resync);
      powerMonitor.on('unlock-screen', resync);

      app.on('activate', () => {
        if (BrowserWindow.getAllWindows().length === 0) {
          void createMainWindow(serverUrl);
        }
      });
    } catch (err) {
      if (splashWindow && !splashWindow.isDestroyed()) {
        splashWindow.close();
        splashWindow = null;
      }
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

let quitAfterFlush = false;
app.on('before-quit', (event) => {
  if (!cardiumServer || quitAfterFlush) return;
  // Push pending local changes to the sync server before shutting down (max. a few seconds)
  event.preventDefault();
  quitAfterFlush = true;
  const srv = cardiumServer;
  cardiumServer = null;
  void (async () => {
    try {
      await srv.syncService.flush(3_000);
    } catch {
      // ignore sync errors on shutdown
    }
    await srv.close().catch(() => undefined);
    app.exit(0);
  })();
});
