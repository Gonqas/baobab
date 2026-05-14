const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('baobabDesktop', {
  getStatus: () => ipcRenderer.invoke('app:get-status'),
  startBackend: () => ipcRenderer.invoke('backend:start'),
  stopBackend: () => ipcRenderer.invoke('backend:stop'),
  restartBackend: () => ipcRenderer.invoke('backend:restart'),
  getScreens: () => ipcRenderer.invoke('screens:list'),
  getConfig: () => ipcRenderer.invoke('config:get'),
  saveConfig: (values) => ipcRenderer.invoke('config:save', values),
  createBackup: () => ipcRenderer.invoke('backup:create'),
  optimizeVideos: () => ipcRenderer.invoke('videos:optimize'),
  setIp: (ip) => ipcRenderer.invoke('ip:set', ip),
  openExternal: (url) => ipcRenderer.invoke('open:external', url),
  openPath: (folder) => ipcRenderer.invoke('open:path', folder),
  openMediaFolder: () => ipcRenderer.invoke('open:media-folder'),
  openBackupFolder: () => ipcRenderer.invoke('open:backup-folder'),
  copyText: (text) => ipcRenderer.invoke('clipboard:write', text),
  showMessage: (options) => ipcRenderer.invoke('dialog:message', options),
  onStatus: (callback) => {
    ipcRenderer.on('app:status', (_event, status) => callback(status));
  },
  onLog: (callback) => {
    ipcRenderer.on('backend:log', (_event, line) => callback(line));
  }
});
