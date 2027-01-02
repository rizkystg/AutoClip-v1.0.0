const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('klipDesktop', {
  isDesktop: true,
  getVersion: () => ipcRenderer.invoke('desktop:get-version'),
  checkForUpdates: () => ipcRenderer.invoke('desktop:check-update'),
  downloadUpdate: () => ipcRenderer.invoke('desktop:download-update'),
  installUpdate: () => ipcRenderer.send('desktop:install-update'),
  onUpdateStatus: (callback) => {
    const handler = (_event, payload) => callback(payload);
    ipcRenderer.on('desktop:update-status', handler);
    return () => ipcRenderer.removeListener('desktop:update-status', handler);
  },
  saveBatchStart: (folderName) => ipcRenderer.invoke('desktop:save-batch-start', { folderName }),
  saveBatchFile: (batchId, fileName, data) =>
    ipcRenderer.invoke('desktop:save-batch-file', { batchId, fileName, data }),
  saveBatchFinish: (batchId, openFolder = true) =>
    ipcRenderer.invoke('desktop:save-batch-finish', { batchId, openFolder }),
  openExportFolder: (folderPath) => ipcRenderer.invoke('desktop:open-export-folder', { folderPath }),
});
