import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import {
  app,
  BrowserWindow,
  dialog,
  globalShortcut,
  ipcMain,
  Menu,
  shell,
  Tray,
  nativeImage,
} from 'electron';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');

const IS_DEV = !app.isPackaged && Boolean(process.env.VITE_DEV_SERVER_URL || process.env.NODE_ENV !== 'production');
const DEV_URL = process.env.VITE_DEV_SERVER_URL || 'http://127.0.0.1:5173';
const PROD_PORT = Number(process.env.KONTUR_API_PORT || 3417);
const APP_URL = IS_DEV ? DEV_URL : `http://127.0.0.1:${PROD_PORT}`;

let mainWindow = null;
let quickCaptureWindow = null;
let tray = null;
let serverProc = null;
let activeShortcut = 'CommandOrControl+Shift+N';

function getConfigPath() {
  return path.join(app.getPath('userData'), 'kontur-desktop.json');
}

function readDesktopConfig() {
  try {
    const raw = fs.readFileSync(getConfigPath(), 'utf-8');
    return JSON.parse(raw);
  } catch {
    return {
      vaultPath: path.join(app.getPath('documents'), 'KonturVault'),
      globalShortcut: 'CommandOrControl+Shift+N',
    };
  }
}

function writeDesktopConfig(cfg) {
  fs.mkdirSync(path.dirname(getConfigPath()), { recursive: true });
  fs.writeFileSync(getConfigPath(), JSON.stringify(cfg, null, 2), 'utf-8');
}

function waitForServer(url, timeoutMs = 15000) {
  const start = Date.now();
  return new Promise((resolve, reject) => {
    const attempt = async () => {
      try {
        const res = await fetch(`${url}/api/health`);
        if (res.ok) return resolve();
      } catch {
        // retry
      }
      if (Date.now() - start > timeoutMs) {
        return reject(new Error('Таймаут запуска локального сервера Контур'));
      }
      setTimeout(attempt, 200);
    };
    attempt();
  });
}

async function startEmbeddedServer(vaultPath) {
  if (IS_DEV) return; // In electron:dev, server is started by concurrently
  if (serverProc) {
    serverProc.kill();
    serverProc = null;
  }

  fs.mkdirSync(vaultPath, { recursive: true });
  const tsxBin = path.join(ROOT_DIR, 'node_modules', '.bin', process.platform === 'win32' ? 'tsx.cmd' : 'tsx');
  const serverEntry = path.join(ROOT_DIR, 'server', 'index.ts');

  serverProc = spawn(tsxBin, [serverEntry], {
    cwd: ROOT_DIR,
    env: {
      ...process.env,
      NODE_ENV: 'production',
      NODE_OPTIONS: '--no-warnings',
      HOST: '127.0.0.1',
      PORT: String(PROD_PORT),
      KONTUR_VAULT_PATH: vaultPath,
    },
    stdio: 'pipe',
  });

  await waitForServer(`http://127.0.0.1:${PROD_PORT}`);
}

function createMainWindow() {
  mainWindow = new BrowserWindow({
    width: 1360,
    height: 860,
    minWidth: 940,
    minHeight: 600,
    title: 'Контур — локальный граф знаний',
    backgroundColor: '#F6F4EF',
    titleBarStyle: process.platform === 'darwin' ? 'hiddenInset' : 'default',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  mainWindow.loadURL(APP_URL);

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('http://') || url.startsWith('https://')) {
      shell.openExternal(url);
    }
    return { action: 'deny' };
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

function openQuickCaptureWindow() {
  if (quickCaptureWindow && !quickCaptureWindow.isDestroyed()) {
    quickCaptureWindow.show();
    quickCaptureWindow.focus();
    quickCaptureWindow.webContents.send('kontur:focus-quick-capture');
    return;
  }

  quickCaptureWindow = new BrowserWindow({
    width: 640,
    height: 440,
    frame: false,
    resizable: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    backgroundColor: '#F6F4EF',
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  quickCaptureWindow.loadURL(`${APP_URL}/?mode=quick-capture`);
  quickCaptureWindow.once('ready-to-show', () => {
    quickCaptureWindow?.show();
    quickCaptureWindow?.focus();
  });

  quickCaptureWindow.on('blur', () => {
    // Keep open while editing, user closes via Esc or save
  });

  quickCaptureWindow.on('closed', () => {
    quickCaptureWindow = null;
  });
}

function registerCaptureShortcut(accelerator) {
  globalShortcut.unregisterAll();
  const target = accelerator || 'CommandOrControl+Shift+N';
  const ok = globalShortcut.register(target, () => {
    openQuickCaptureWindow();
  });
  if (ok) activeShortcut = target;
  return ok;
}

function setupTray() {
  try {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 16 16"><circle cx="8" cy="4" r="2.2" fill="#2F6F5E"/><circle cx="4" cy="12" r="2" fill="#2F6F5E"/><circle cx="12" cy="11" r="2" fill="#2F6F5E"/><path d="M4 12 L8 4 L12 11 Z" stroke="#2F6F5E" stroke-width="1.3" fill="none"/></svg>`;
    const icon = nativeImage.createFromDataURL(
      `data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}`
    );
    tray = new Tray(icon);
    tray.setToolTip('Контур — локальный граф знаний');
    tray.setContextMenu(
      Menu.buildFromTemplate([
        {
          label: 'Открыть Контур',
          click: () => {
            if (!mainWindow) createMainWindow();
            else {
              mainWindow.show();
              mainWindow.focus();
            }
          },
        },
        {
          label: `Быстрая заметка (${activeShortcut})`,
          click: () => openQuickCaptureWindow(),
        },
        { type: 'separator' },
        { label: 'Выход', click: () => app.quit() },
      ])
    );
  } catch {
    // Tray optional on headless/minimal Linux WMs
  }
}

app.whenReady().then(async () => {
  const cfg = readDesktopConfig();
  try {
    await startEmbeddedServer(cfg.vaultPath);
  } catch (err) {
    dialog.showErrorBox('Ошибка запуска Контура', String(err));
    app.quit();
    return;
  }

  createMainWindow();
  setupTray();
  registerCaptureShortcut(cfg.globalShortcut);

  ipcMain.handle('kontur:get-info', () => ({
    isElectron: true,
    platform: process.platform,
    globalShortcut: activeShortcut,
    vaultPath: readDesktopConfig().vaultPath,
  }));

  ipcMain.handle('kontur:select-vault-folder', async () => {
    const res = await dialog.showOpenDialog({
      title: 'Выберите папку хранилища Markdown (.md)',
      properties: ['openDirectory', 'createDirectory'],
    });
    if (res.canceled || res.filePaths.length === 0) return null;
    const chosen = res.filePaths[0];
    const next = { ...readDesktopConfig(), vaultPath: chosen };
    writeDesktopConfig(next);
    if (!IS_DEV) {
      await startEmbeddedServer(chosen);
      mainWindow?.reload();
    }
    return chosen;
  });

  ipcMain.handle('kontur:open-path', async (_e, folderPath) => {
    if (typeof folderPath === 'string' && fs.existsSync(folderPath)) {
      await shell.openPath(folderPath);
      return true;
    }
    return false;
  });

  ipcMain.handle('kontur:set-shortcut', (_e, shortcut) => {
    const ok = registerCaptureShortcut(shortcut);
    if (ok) {
      writeDesktopConfig({ ...readDesktopConfig(), globalShortcut: shortcut });
    }
    return { ok, shortcut: activeShortcut };
  });

  ipcMain.handle('kontur:close-quick-capture', (_e, notifyMain = false) => {
    if (notifyMain && mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('kontur:note-captured');
    }
    quickCaptureWindow?.hide();
  });

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createMainWindow();
  });
});

app.on('will-quit', () => {
  globalShortcut.unregisterAll();
  if (serverProc) {
    serverProc.kill();
    serverProc = null;
  }
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
