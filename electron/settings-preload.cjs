// The Settings window's only bridge (page: settings.html → src/settings/). It can read the settings, ask main to
// change one (main checks every key and value), and use the Cloudflare key, local model and memory helpers.
// Nothing else from Node. Types: src/settings/bridge.ts.
const { contextBridge, ipcRenderer } = require('electron');

const listen = (channel) => (fn) => {
  const h = (_e, data) => fn(data);
  ipcRenderer.on(channel, h);
  return () => ipcRenderer.off(channel, h);
};

contextBridge.exposeInMainWorld('panel', {
  get: () => ipcRenderer.invoke('panel:get'),
  set: (key, value) => ipcRenderer.invoke('panel:set', key, value),
  onState: listen('panel:state'), // a setting changed (here, in the tray, or by her)
  onGoto: listen('panel:goto'), // open a section ("brain") in the already open window
  forgetAllowed: (key) => ipcRenderer.invoke('panel:forget-allowed', key),
  open: (what) => ipcRenderer.send('panel:open', what), // 'memory' | 'log' | 'forget' | 'lab'
  cfSave: (accountId, token) => ipcRenderer.invoke('mimi:cf-save', { accountId, token }),
  cfRemove: () => ipcRenderer.invoke('mimi:cf-remove'),
  ollamaStatus: () => ipcRenderer.invoke('mimi:ollama-status'),
  ollamaPull: () => ipcRenderer.invoke('mimi:ollama-pull'),
  onPullProgress: listen('mimi:pull-progress'),
  getOllama: () => ipcRenderer.send('mimi:get-ollama'),
  checkUpdates: () => ipcRenderer.invoke('panel:update-check'),
  startUpdate: () => ipcRenderer.send('panel:update-start'), // she shows the progress in her bubble
});
