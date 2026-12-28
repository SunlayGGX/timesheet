const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('api', {
  call: (channel, ...args) => ipcRenderer.invoke(channel, ...args),
  onDbChanged: fn => ipcRenderer.on('db-changed', () => fn()),
  onLive: fn => ipcRenderer.on('live', (_e, live) => fn(live)),
  onAskSubmit: fn => ipcRenderer.on('ask-submit', (_e, ws) => fn(ws)),
  onUpdateProgress: fn => ipcRenderer.on('update-progress', (_e, pct) => fn(pct)),
  onUpdateDone: fn => ipcRenderer.on('update-done', (_e, r) => fn(r)),
  onQuit: fn => ipcRenderer.on('quit', () => fn()),
  onUpdateAvailable: fn => ipcRenderer.on('update-available', (_e, v) => fn(v)),
  onRemote: fn => {
    ipcRenderer.on('remote-snapshot', (_e, data) => fn('snapshot', data));
    ipcRenderer.on('remote-status', (_e, status) => fn('status', status));
  },
});
