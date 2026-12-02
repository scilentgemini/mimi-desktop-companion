// The only bridge between Mimi's page and the OS. The page gets `window.desk` and nothing else from Node,
// so even if something odd ever ran in the page it couldn't touch files. Types: src/companion/desk.ts.
const { contextBridge, ipcRenderer } = require('electron');

const listen = (channel) => (fn) => {
  const h = (_e, data) => fn(data);
  ipcRenderer.on(`mimi:${channel}`, h);
  return () => ipcRenderer.off(`mimi:${channel}`, h);
};

contextBridge.exposeInMainWorld('desk', {
  platform: process.platform,
  onScreen: listen('screen'),
  onCursor: listen('cursor'),
  onActivity: listen('activity'),
  onAway: listen('away'),
  onBack: listen('back'),
  onSummon: listen('summon'),
  onCome: listen('come'),
  onBlur: listen('blur'),
  onSettings: listen('settings'),
  onApp: listen('app'),
  appNow: () => ipcRenderer.invoke('mimi:app-now'),
  setClickable: (on) => ipcRenderer.send('mimi:clickable', !!on),
  ollama: (body) => ipcRenderer.invoke('mimi:ollama', body),
  memoryLoad: () => ipcRenderer.invoke('mimi:memory-load'),
  memorySave: (data) => ipcRenderer.send('mimi:memory-save', data),
  onMemoryWiped: listen('memory-wiped'),
  ollamaStatus: () => ipcRenderer.invoke('mimi:ollama-status'),
  focus: () => ipcRenderer.send('mimi:focus'),
  showNow: () => ipcRenderer.send('mimi:show-now'),
  dev: (cmd) => ipcRenderer.invoke('mimi:dev', cmd), // test hook; does nothing in the built app
  onQuiet: listen('quiet'),
  release: () => ipcRenderer.send('mimi:release'),
});
