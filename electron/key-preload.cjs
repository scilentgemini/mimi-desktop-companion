// The Cloudflare key window's only bridge: check-and-save, remove, and whether a key is saved.
// The token goes straight to the main process, which encrypts it; nothing here keeps it.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('cfKey', {
  status: () => ipcRenderer.invoke('mimi:cf-status'),
  save: (accountId, token) => ipcRenderer.invoke('mimi:cf-save', { accountId, token }),
  remove: () => ipcRenderer.invoke('mimi:cf-remove'),
});
