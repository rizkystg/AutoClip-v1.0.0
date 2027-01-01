const { app, BrowserWindow, dialog, ipcMain, shell } = require('electron');
const { spawn, spawnSync } = require('child_process');
const fs = require('fs');
const http = require('http');
const net = require('net');
const path = require('path');

let mainWindow = null;
let serverProc = null;
let autoUpdater = null;
let autoInstallWhenDownloaded = false;
let manualCheckInProgress = false;

function sendUpdateStatus(payload) {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('desktop:update-status', payload);
  }
}

function isUpdaterConfigured() {
  if (!app.isPackaged) return false;
  try {
    const cfgPath = path.join(process.resourcesPath, 'app-update.yml');
    if (!fs.existsSync(cfgPath)) return false;
    const raw = fs.readFileSync(cfgPath, 'utf8');
    if (!raw || raw.includes('GANTI_USERNAME_GITHUB')) return false;
    return true;
  } catch {
    return false;
  }
}

function setupAutoUpdater() {
  ipcMain.handle('desktop:get-version', () => app.getVersion());

  ipcMain.handle('desktop:check-update', async () => {
    autoInstallWhenDownloaded = true;
    manualCheckInProgress = true;
    if (!app.isPackaged) {
      autoInstallWhenDownloaded = false;
      manualCheckInProgress = false;
      const msg = 'Auto-update hanya aktif pada aplikasi .exe hasil build (Setup installer).';
      sendUpdateStatus({ status: 'unconfigured', message: msg });
      return { ok: false, error: msg };
    }
    if (!isUpdaterConfigured()) {
      autoInstallWhenDownloaded = false;
      manualCheckInProgress = false;
      const msg = 'Isi username & repo GitHub di desktop/package.json sebelum merilis update.';
      sendUpdateStatus({ status: 'unconfigured', message: msg });
      return { ok: false, error: msg };
    }
    if (!autoUpdater) {
      autoInstallWhenDownloaded = false;
      manualCheckInProgress = false;
      const msg = 'Modul electron-updater tidak tersedia.';
      sendUpdateStatus({ status: 'error', message: msg });
      return { ok: false, error: msg };
    }
    try {
      await autoUpdater.checkForUpdates();
      return { ok: true };
    } catch (err) {
      autoInstallWhenDownloaded = false;
      const wasManual = manualCheckInProgress;
      manualCheckInProgress = false;
      const msg = err instanceof Error ? err.message : 'Gagal memeriksa pembaruan.';
      if (/No published versions/i.test(msg)) {
        if (wasManual) {
          sendUpdateStatus({ status: 'not-available', version: app.getVersion(), manual: true });
        }
        return { ok: true };
      }
      if (wasManual) {
        const cleanMsg = /Cannot find latest\.yml/i.test(msg)
          ? 'File latest.yml belum ada di GitHub Releases (harus diunggah bersama file .exe).'
          : msg;
        sendUpdateStatus({ status: 'error', message: cleanMsg });
      }
      return { ok: false, error: msg };
    }
  });

  ipcMain.handle('desktop:download-update', async () => {
    if (!autoUpdater) return { ok: false, error: 'Updater tidak tersedia.' };
    try {
      await autoUpdater.downloadUpdate();
      return { ok: true };
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Gagal mengunduh pembaruan.';
      sendUpdateStatus({ status: 'error', message: msg });
      return { ok: false, error: msg };
    }
  });

  ipcMain.on('desktop:install-update', () => {
    if (autoUpdater) {
      stopBackendServer();
      autoUpdater.quitAndInstall(false, true);
    }
  });

  if (!isUpdaterConfigured()) return;

  try {
    ({ autoUpdater } = require('electron-updater'));
    autoUpdater.autoDownload = true;
    autoUpdater.autoInstallOnAppQuit = true;

    autoUpdater.on('checking-for-update', () => {
      sendUpdateStatus({ status: 'checking', manual: manualCheckInProgress });
    });

    autoUpdater.on('update-available', (info) => {
      manualCheckInProgress = false;
      sendUpdateStatus({
        status: 'available',
        version: info?.version || '',
      });
    });

    autoUpdater.on('update-not-available', () => {
      autoInstallWhenDownloaded = false;
      const wasManual = manualCheckInProgress;
      manualCheckInProgress = false;
      sendUpdateStatus({
        status: 'not-available',
        version: app.getVersion(),
        manual: wasManual,
      });
    });

    autoUpdater.on('download-progress', (progress) => {
      sendUpdateStatus({
        status: 'downloading',
        percent: Math.round(Number(progress?.percent) || 0),
      });
    });

    autoUpdater.on('update-downloaded', (info) => {
      const willAutoInstall = autoInstallWhenDownloaded;
      autoInstallWhenDownloaded = false;
      manualCheckInProgress = false;
      sendUpdateStatus({
        status: 'downloaded',
        version: info?.version || '',
        autoInstalling: willAutoInstall,
      });
      if (willAutoInstall) {
        setTimeout(() => {
          stopBackendServer();
          autoUpdater.quitAndInstall(true, true);
        }, 1800);
      }
    });

    autoUpdater.on('error', (err) => {
      autoInstallWhenDownloaded = false;
      const wasManual = manualCheckInProgress;
      manualCheckInProgress = false;
      const msg = err instanceof Error ? err.message : String(err);
      if (/No published versions/i.test(msg)) {
        if (wasManual) {
          sendUpdateStatus({
            status: 'not-available',
            version: app.getVersion(),
            manual: true,
          });
        }
        return;
      }
      if (wasManual) {
        const cleanMsg = /Cannot find latest\.yml/i.test(msg)
          ? 'File latest.yml belum ada di GitHub Releases (harus diunggah bersama file .exe).'
          : msg;
        sendUpdateStatus({
          status: 'error',
          message: cleanMsg,
        });
      }
    });
  } catch {
    autoUpdater = null;
  }
}

function findAvailablePort(preferred = 3000) {
  return new Promise((resolve) => {
    const tester = net.createServer();
    tester.once('error', () => {
      const fallback = net.createServer();
      fallback.listen(0, '127.0.0.1', () => {
        const addr = fallback.address();
        const port = typeof addr === 'object' && addr ? addr.port : 3000;
        fallback.close(() => resolve(port));
      });
    });
    tester.once('listening', () => {
      tester.close(() => resolve(preferred));
    });
    tester.listen(preferred, '127.0.0.1');
  });
}

function waitForHealth(port, timeoutMs = 15000) {
  const started = Date.now();
  return new Promise((resolve, reject) => {
    const tick = () => {
      const req = http.get(`http://127.0.0.1:${port}/api/health`, (res) => {
        res.resume();
        if (res.statusCode === 200) {
          resolve();
        } else {
          retry();
        }
      });
      req.on('error', retry);
      req.setTimeout(1500, () => {
        req.destroy();
        retry();
      });
    };

    const retry = () => {
      if (Date.now() - started >= timeoutMs) {
        reject(new Error('Server lokal AutoClip v1.0.0 gagal merespons tepat waktu.'));
        return;
      }
      setTimeout(tick, 250);
    };

    tick();
  });
}

function resolveEnvDirectory() {
  const exeDir = path.dirname(process.execPath);
  const portableEnv = path.join(exeDir, '.env');
  if (app.isPackaged && fs.existsSync(portableEnv)) {
    return exeDir;
  }

  const rootEnv = path.join(__dirname, '..', '.env');
  if (!app.isPackaged && fs.existsSync(rootEnv)) {
    return path.join(__dirname, '..');
  }

  const userDir = app.getPath('userData');
  fs.mkdirSync(userDir, { recursive: true });
  return userDir;
}

function ensureEnvFile(envDir) {
  const envPath = path.join(envDir, '.env');
  if (!fs.existsSync(envPath)) {
    const exampleSrc = path.join(__dirname, 'app', '.env.example');
    if (fs.existsSync(exampleSrc)) {
      fs.copyFileSync(exampleSrc, envPath);
    } else {
      fs.writeFileSync(envPath, 'GEMINI_API_KEY="MY_GEMINI_API_KEY"\n', 'utf8');
    }
  }
  const content = fs.readFileSync(envPath, 'utf8');
  const match = content.match(/^\s*GEMINI_API_KEY\s*=\s*(.+)\s*$/m);
  const fileVal = match ? match[1].trim().replace(/^["']|["']$/g, '') : '';
  const envVal = (process.env.GEMINI_API_KEY || '').trim().replace(/^["']|["']$/g, '');
  const hasRealKey = Boolean(
    (fileVal && fileVal !== 'MY_GEMINI_API_KEY') ||
      (envVal && envVal !== 'MY_GEMINI_API_KEY')
  );
  return { envPath, hasRealKey };
}

function startBackendServer(port, envDir) {
  const serverEntry = path.join(__dirname, 'app', 'server.mjs');
  if (!fs.existsSync(serverEntry)) {
    throw new Error(
      'File backend server.mjs belum ditemukan. Jalankan build-desktop-windows.bat terlebih dahulu.'
    );
  }

  serverProc = spawn(process.execPath, [serverEntry], {
    cwd: envDir,
    env: {
      ...process.env,
      ELECTRON_RUN_AS_NODE: '1',
      NODE_ENV: 'production',
      PORT: String(port),
    },
    stdio: 'ignore',
    windowsHide: true,
  });

  serverProc.on('exit', () => {
    serverProc = null;
  });
}

function stopBackendServer() {
  if (serverProc && serverProc.exitCode === null) {
    try {
      serverProc.kill();
    } catch {
      // ignore
    }
    serverProc = null;
  }
}

async function createDesktopWindow() {
  const envDir = resolveEnvDirectory();
  const { envPath, hasRealKey } = ensureEnvFile(envDir);
  const skipMarkerPath = path.join(app.getPath('userData'), '.skip-env-prompt');

  if (!hasRealKey && !fs.existsSync(skipMarkerPath)) {
    const result = await dialog.showMessageBox({
      type: 'info',
      title: 'Konfigurasi API Key - AutoClip v1.0.0',
      message: 'GEMINI_API_KEY belum diisi di file .env khusus aplikasi desktop.',
      detail:
        `Lokasi file .env aplikasi:\n${envPath}\n\n` +
        'Klik "Buka File .env" untuk mengisi kunci API lalu Save (Ctrl+S) dan tutup Notepad agar tidak muncul lagi.',
      buttons: ['Buka File .env', 'Buka AI Studio', 'Lanjut Tanpa Key'],
      defaultId: 0,
      cancelId: 2,
      checkboxLabel: 'Jangan tampilkan pengingat ini lagi',
      checkboxChecked: false,
    });
    if (result.checkboxChecked && result.response === 2) {
      try {
        fs.writeFileSync(skipMarkerPath, '1', 'utf8');
      } catch {
        // ignore
      }
    }
    if (result.response === 0) {
      if (process.platform === 'win32') {
        spawnSync('notepad.exe', [envPath], { stdio: 'ignore' });
      } else {
        await shell.openPath(envPath);
      }
    } else if (result.response === 1) {
      await shell.openExternal('https://aistudio.google.com/apikey');
    }
  }

  const port = await findAvailablePort(3000);
  startBackendServer(port, envDir);
  await waitForHealth(port);

  mainWindow = new BrowserWindow({
    width: 1360,
    height: 860,
    minWidth: 1024,
    minHeight: 680,
    title: 'AutoClip v1.0.0',
    backgroundColor: '#0E1014',
    autoHideMenuBar: true,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      preload: path.join(__dirname, 'preload.cjs'),
    },
  });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('http://') || url.startsWith('https://')) {
      shell.openExternal(url);
    }
    return { action: 'deny' };
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
  });

  await mainWindow.loadURL(`http://127.0.0.1:${port}`);

  if (autoUpdater && isUpdaterConfigured()) {
    setTimeout(() => {
      autoUpdater.checkForUpdates().catch(() => {});
    }, 4000);
  }
}

app.whenReady().then(() => {
  setupAutoUpdater();
  createDesktopWindow().catch((err) => {
    dialog.showErrorBox(
      'Gagal Membuka AutoClip v1.0.0',
      err instanceof Error ? err.message : String(err)
    );
    app.quit();
  });
});

app.on('before-quit', stopBackendServer);

app.on('window-all-closed', () => {
  stopBackendServer();
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
