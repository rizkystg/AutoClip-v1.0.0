const { app, BrowserWindow, dialog, ipcMain, shell } = require('electron');
const { spawn } = require('child_process');
const crypto = require('crypto');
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

const activeBatchFolders = new Map();
const allowedExportFolders = new Set();

function sanitizeExportSegment(raw, fallback) {
  const cleaned = path
    .basename(String(raw || ''))
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, '')
    .replace(/\.{2,}/g, '.')
    .trim()
    .replace(/^[.\s]+|[.\s]+$/g, '');
  if (!cleaned) return fallback;
  return cleaned.slice(0, 100);
}

function setupBatchExportIpc() {
  ipcMain.handle('desktop:save-batch-start', async (_event, payload) => {
    try {
      const baseDir = path.resolve(app.getPath('downloads'), 'AutoClip');
      fs.mkdirSync(baseDir, { recursive: true });
      const safeFolder = sanitizeExportSegment(payload?.folderName, 'AutoClip-Export');
      const targetDir = path.resolve(baseDir, safeFolder);
      if (!targetDir.startsWith(baseDir + path.sep)) {
        return { ok: false, error: 'Nama folder ekspor tidak valid.' };
      }
      fs.mkdirSync(targetDir, { recursive: true });
      const batchId = crypto.randomBytes(12).toString('hex');
      activeBatchFolders.set(batchId, targetDir);
      allowedExportFolders.add(targetDir);
      return { ok: true, batchId, folderPath: targetDir };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : 'Gagal membuat folder ekspor.',
      };
    }
  });

  ipcMain.handle('desktop:save-batch-file', async (_event, payload) => {
    try {
      const batchId = typeof payload?.batchId === 'string' ? payload.batchId : '';
      const targetDir = activeBatchFolders.get(batchId);
      if (!targetDir) {
        return { ok: false, error: 'Sesi penyimpanan folder tidak ditemukan.' };
      }
      const safeFile = sanitizeExportSegment(payload?.fileName, '');
      if (!safeFile) {
        return { ok: false, error: 'Nama file tidak valid.' };
      }
      const targetFile = path.resolve(targetDir, safeFile);
      if (!targetFile.startsWith(targetDir + path.sep)) {
        return { ok: false, error: 'Lokasi file di luar folder tujuan.' };
      }
      const rawData = payload?.data;
      let buf;
      if (Buffer.isBuffer(rawData)) {
        buf = rawData;
      } else if (rawData instanceof Uint8Array) {
        buf = Buffer.from(rawData.buffer, rawData.byteOffset, rawData.byteLength);
      } else if (rawData instanceof ArrayBuffer) {
        buf = Buffer.from(rawData);
      } else {
        return { ok: false, error: 'Data file tidak valid.' };
      }
      fs.writeFileSync(targetFile, buf);
      return { ok: true };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : 'Gagal menyimpan file ke folder.',
      };
    }
  });

  ipcMain.handle('desktop:save-batch-finish', async (_event, payload) => {
    const batchId = typeof payload?.batchId === 'string' ? payload.batchId : '';
    const targetDir = activeBatchFolders.get(batchId);
    if (!targetDir) {
      return { ok: false, error: 'Sesi penyimpanan folder tidak ditemukan.' };
    }
    activeBatchFolders.delete(batchId);
    if (payload?.openFolder && allowedExportFolders.has(targetDir)) {
      await shell.openPath(targetDir).catch(() => {});
    }
    return { ok: true, folderPath: targetDir };
  });

  ipcMain.handle('desktop:open-export-folder', async (_event, payload) => {
    const requested = typeof payload?.folderPath === 'string' ? path.resolve(payload.folderPath) : '';
    if (!requested || !allowedExportFolders.has(requested) || !fs.existsSync(requested)) {
      return { ok: false };
    }
    await shell.openPath(requested).catch(() => {});
    return { ok: true };
  });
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
        reject(new Error(`Server lokal AutoClip v${app.getVersion()} gagal merespons tepat waktu.`));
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
  const content = fs.readFileSync(envPath, 'utf8').replace(/^\uFEFF/, '');
  const match = content.match(/^\s*GEMINI_API_KEY\s*=\s*(.+)\s*$/m);
  const fileVal = match ? match[1].trim().replace(/^["']|["']$/g, '') : '';
  const envVal = (process.env.GEMINI_API_KEY || '').trim().replace(/^["']|["']$/g, '');
  const validFileKey = fileVal && fileVal !== 'MY_GEMINI_API_KEY' ? fileVal : '';
  const validEnvKey = envVal && envVal !== 'MY_GEMINI_API_KEY' ? envVal : '';
  const apiKey = validFileKey || validEnvKey || '';
  const hasRealKey = Boolean(apiKey);
  return { envPath, hasRealKey, apiKey };
}

function startBackendServer(port, envDir, apiKey = '') {
  const serverEntry = path.join(__dirname, 'app', 'server.mjs');
  if (!fs.existsSync(serverEntry)) {
    throw new Error(
      'File backend server.mjs belum ditemukan. Jalankan build-desktop-windows.bat terlebih dahulu.'
    );
  }

  const childEnv = {
    ...process.env,
    ELECTRON_RUN_AS_NODE: '1',
    NODE_ENV: 'production',
    PORT: String(port),
    AUTOCLIP_VERSION: app.getVersion(),
  };
  if (apiKey) {
    childEnv.GEMINI_API_KEY = apiKey;
  }

  serverProc = spawn(process.execPath, [serverEntry], {
    cwd: envDir,
    env: childEnv,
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

function openEnvInEditor(envPath) {
  if (process.platform === 'win32') {
    const child = spawn('notepad.exe', [envPath], {
      detached: true,
      stdio: 'ignore',
    });
    child.unref();
  } else {
    shell.openPath(envPath).catch(() => {});
  }
}

async function createDesktopWindow() {
  const envDir = resolveEnvDirectory();
  let envState = ensureEnvFile(envDir);
  const skipMarkerPath = path.join(app.getPath('userData'), '.skip-env-prompt');

  if (!envState.hasRealKey && !fs.existsSync(skipMarkerPath)) {
    openEnvInEditor(envState.envPath);
    let extraNote = '';
    while (!envState.hasRealKey) {
      const result = await dialog.showMessageBox({
        type: 'info',
        title: `Konfigurasi API Key - AutoClip v${app.getVersion()}`,
        message: 'Isi GEMINI_API_KEY di Notepad yang baru dibuka.',
        detail:
          `${extraNote}` +
          `Lokasi file .env:\n${envState.envPath}\n\n` +
          '1. Ambil API Key gratis di https://aistudio.google.com/apikey\n' +
          '2. Ganti MY_GEMINI_API_KEY di Notepad lalu tekan Ctrl+S untuk menyimpan.\n' +
          '3. Klik "Sudah Disimpan, Buka AutoClip".',
        buttons: ['Sudah Disimpan, Buka AutoClip', 'Buka AI Studio', 'Lanjut Tanpa Key'],
        defaultId: 0,
        cancelId: 2,
        checkboxLabel: 'Jangan tampilkan pengingat ini lagi',
        checkboxChecked: false,
      });

      if (result.response === 1) {
        await shell.openExternal('https://aistudio.google.com/apikey');
        openEnvInEditor(envState.envPath);
        extraNote = '';
        continue;
      }

      if (result.response === 2) {
        if (result.checkboxChecked) {
          try {
            fs.writeFileSync(skipMarkerPath, '1', 'utf8');
          } catch {
            // ignore
          }
        }
        break;
      }

      envState = ensureEnvFile(envDir);
      if (!envState.hasRealKey) {
        openEnvInEditor(envState.envPath);
        extraNote =
          'API Key di file .env belum tersimpan atau masih berisi MY_GEMINI_API_KEY. Pastikan Anda menekan Ctrl+S di Notepad terlebih dahulu.\n\n';
      }
    }
  }

  const port = await findAvailablePort(3000);
  startBackendServer(port, envDir, envState.apiKey);
  await waitForHealth(port);

  mainWindow = new BrowserWindow({
    width: 1360,
    height: 860,
    minWidth: 1024,
    minHeight: 680,
    title: `AutoClip v${app.getVersion()}`,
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
  setupBatchExportIpc();
  createDesktopWindow().catch((err) => {
    dialog.showErrorBox(
      `Gagal Membuka AutoClip v${app.getVersion()}`,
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
