const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('api', {
  call: (channel, ...args) => ipcRenderer.invoke(channel, ...args),
  onDbChanged: fn => ipcRenderer.on('db-changed', () => fn()),
  onRemote: fn => {
    ipcRenderer.on('remote-snapshot', (_e, data) => fn('snapshot', data));
    ipcRenderer.on('remote-status', (_e, status) => fn('status', status));
  },
});
