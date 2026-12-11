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
  findFiles: (q) => ipcRenderer.invoke('mimi:find-files', q), // { words, kind, from, to } → up to 5 matches
  listAppWindows: () => ipcRenderer.invoke('mimi:app-windows'),
  focusAppWindow: (id) => ipcRenderer.invoke('mimi:focus-window', id),
  listAudioDevices: () => ipcRenderer.invoke('mimi:audio-devices'),
  switchAudioDevice: (id) => ipcRenderer.invoke('mimi:audio-switch', id),
  openKnownFolder: (name) => ipcRenderer.invoke('mimi:open-known-folder', name), // 'downloads', 'documents', …
  openFile: (n, how) => ipcRenderer.invoke('mimi:file-open', n, how), // n-th of that list; how: 'open' | 'show'
  screenNow: () => ipcRenderer.invoke('mimi:screen-now'),
  ready: () => ipcRenderer.send('mimi:ready'), // listeners set up: send settings and the rest
  cross: (x, y) => ipcRenderer.send('mimi:cross', x, y), // carried or thrown past her screen's edge (desktop point)
  onCursor: listen('cursor'),
  onActivity: listen('activity'),
  onAway: listen('away'),
  onPower: listen('power'),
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
  onWelcome: listen('welcome'), // first launch: ask which brain
  welcome: (choice) => ipcRenderer.invoke('mimi:welcome', choice),
  getOllama: () => ipcRenderer.send('mimi:get-ollama'),
  ollamaPull: () => ipcRenderer.invoke('mimi:ollama-pull'),
  onPullProgress: listen('pull-progress'),
  onUpdate: listen('update'), // a newer version of her is out (electron/updates.js)
  updateStart: () => ipcRenderer.invoke('mimi:update-start'),
  updateLater: () => ipcRenderer.send('mimi:update-later'),
  onUpdateProgress: listen('update-progress'),
  focus: () => ipcRenderer.send('mimi:focus'),
  showNow: () => ipcRenderer.send('mimi:show-now'),
  act: (action) => ipcRenderer.invoke('mimi:act', action),
  voiceStatus: () => ipcRenderer.invoke('mimi:voice-status'),
  voiceDownload: () => ipcRenderer.invoke('mimi:voice-download'),
  voiceRead: () => ipcRenderer.invoke('mimi:voice-read'),
  micAccess: () => ipcRenderer.invoke('mimi:mic-access'),
  cloudTranscribe: (wavBase64) => ipcRenderer.invoke('mimi:cf-transcribe', wavBase64),
  cloudChat: (input) => ipcRenderer.invoke('mimi:cf-chat', input),
  // Streamed: `onText` gets the reply so far as each piece arrives; resolves with the whole reply.
  cloudChatStream: (input, onText) => {
    const id = Math.random().toString(36).slice(2);
    const listener = (_e, m) => { if (m.id === id) onText(m.text); };
    ipcRenderer.on('mimi:cf-chunk', listener);
    return ipcRenderer.invoke('mimi:cf-chat-stream', { id, input }).finally(() => ipcRenderer.removeListener('mimi:cf-chunk', listener));
  },
  onVoiceProgress: listen('voice-progress'),
  onListenOnce: listen('listen-once'),
  onHidden: listen('hidden'),
  allow: (key) => ipcRenderer.send('mimi:allow', key),
  dev: (cmd) => ipcRenderer.invoke('mimi:dev', cmd), // test hook; does nothing in the built app
  onQuiet: listen('quiet'),
  focusFor: (minutes) => ipcRenderer.invoke('mimi:focus-session', minutes),
  endFocusSession: () => ipcRenderer.invoke('mimi:focus-session-stop'),
  onFocusTimer: listen('focus-timer'),
  onFocusEnded: listen('focus-ended'),
  release: () => ipcRenderer.send('mimi:release'),
});
