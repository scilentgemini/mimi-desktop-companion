// Mimi's desktop body: the Electron "main process". It owns the OS side only: one transparent window over the
// screen, the tray icon, the hotkey, and senses a web page can't have (cursor anywhere, real idle time, lock/sleep).
// Everything that makes her *her* (mood, ears, chat-brain, how she moves) runs in the page: src/.
//
// Dev:   npm run dev          (Vite dev server + this, with hot reload of the page)
// Built: npm run build && npm start
import { app, BrowserWindow, dialog, globalShortcut, ipcMain, Menu, nativeImage, nativeTheme, net, powerMonitor, protocol, safeStorage, screen, session, shell, systemPreferences, Tray } from 'electron';
import { execFile, spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { appendFileSync, createWriteStream, existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, normalize, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import * as updates from './updates.js';
import * as files from './files.js';
import { focusAppWindow, listAppWindows, listAudioDevices, setAudioDevice, system, SYSTEM_ACTIONS } from './system.js';

const here = dirname(fileURLToPath(import.meta.url));
const DEV_URL = process.env.MIMI_DEV_URL; // set by scripts/desktop.mjs
const DIST = join(here, '..', 'dist');
// Summon shortcuts to pick from in the tray. Every shortcut collides with *something* in some app; these collide least.
// Tap-to-talk shortcuts: press once, then say one sentence.
const LISTEN_KEYS = ['CommandOrControl+Shift+Enter', 'Control+Alt+Space', 'CommandOrControl+Shift+K'];
const HOTKEYS = ['CommandOrControl+Shift+Space', 'Control+Alt+M', 'CommandOrControl+Shift+M', 'Alt+Space'];
const OLLAMA = 'http://127.0.0.1:11434'; // a local model server (https://ollama.com), if you run one
const CURSOR_MS = 33; // ~30 Hz: smooth enough for her eyes, far below what anyone would notice in CPU

// Smoke test (CI only): MIMI_SMOKE=<report.json> starts her with a throwaway data folder, checks she comes up and
// that this system's pieces work, writes the report and quits (see smokeTest() at the end). Unset for everyone else.
const SMOKE = process.env.MIMI_SMOKE;
if (SMOKE) {
  app.setPath('userData', join(app.getPath('temp'), `mimi-smoke-${process.pid}`));
  // CI machines have no GPU, and Chromium no longer falls back to software WebGL by itself.
  app.commandLine.appendSwitch('enable-unsafe-swiftshader');
}

// Only one Mimi: a second launch just calls the first one over.
if (!app.requestSingleInstanceLock()) app.quit();

// The built page is served from app://mimi/ rather than file://, so fetch(), absolute paths ('/models/mimi.glb')
// and localStorage behave exactly like on the website.
protocol.registerSchemesAsPrivileged([{ scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true } }]);

let win = null;
let tray = null;
let lastMenu = null; // the tray menu as last built (Electron can't read it back from the tray)
let hotkey = null; // the shortcut actually registered (null = none / taken by another app)

// --- Settings -------------------------------------------------------------------------------------------------
// Your choices from the Settings window (and the tray's quick toggles), kept in the app's own data folder (~/Library/Application Support/mimi/settings.json
// on a Mac, %APPDATA%\mimi\settings.json on Windows), so they survive restarts. Only choice *names* live here;
// what "large" or "zippy" means is in src/companion/settings.ts. To add one: a list here + a value there.
const CHOICES = {
  style: [['3d', '3D'], ['pixel', 'Pixel art']],
  brain: [['local', 'Local model (Ollama)'], ['cloudflare', 'Cloudflare (sends your chats)'], ['tiny', 'Her own little brain']],
  size: [['small', 'Small'], ['medium', 'Medium'], ['large', 'Large']],
  speed: [['calm', 'Calm'], ['normal', 'Normal'], ['zippy', 'Zippy']],
  personality: [['steady', 'Predictable'], ['balanced', 'Balanced'], ['impulsive', 'Impulsive']],
  replies: [['careful', 'Careful'], ['normal', 'Normal'], ['playful', 'Playful']],
  hearing: [['local', 'On this computer (Whisper)'], ['cloudflare', 'Cloudflare (sends what you say)'], ['basic', 'Basic (fastest, less accurate)']],
};
// On/off settings the Settings window may switch (anything else it sends is refused).
const TOGGLES = ['stayPut', 'edges', 'speak', 'listen', 'noticeApps', 'noticeWindows', 'showThoughts', 'startAtLogin', 'updates'];
const DEFAULTS = {
  style: 'pixel',
  brain: 'local', localModel: 'bonsai-2:4b',
  size: 'small', speed: 'normal', personality: 'balanced', replies: 'normal',
  stayPut: false, showThoughts: false, hotkey: HOTKEYS[0], startAtLogin: false,
  edges: false, // when she wanders, she keeps to the edges and corners of the screen (src/companion/life.ts)
  noticeApps: false, // off until you switch it on: she doesn't look at what you're doing unless you want her to
  noticeWindows: false, // window titles are only read on request, to switch apps or for a work session
  allowed: [], // apps and sites you've said yes to once ("app:spotify", "site:youtube.com"); she asks before others
  speak: false, // read her replies out loud (system voice, offline)
  listen: false, // listen for "mimi" all the time (microphone stays on); tap-to-talk works without it
  listenHotkey: LISTEN_KEYS[0], // tap once, say one sentence
  hearing: 'local', // who turns your spoken sentence into text: 'local' (Whisper here), 'cloudflare', 'basic' (Vosk only)
  screen: 'main', // the screen she lives on: 'main' or a display id (you pick it, or drag her there); see herDisplay()
  screenName: '', // that screen's name, to find it again if its id changes after unplugging it
  updates: true, // look for a newer version of her now and then (she always asks before updating; electron/updates.js)
  welcomed: false, // she has asked which brain you want (first launch); see the welcome in src/companion/Welcome.tsx
};
let settings = { ...DEFAULTS };
let windowTargets = new Map();
let windowTargetsExpire = 0;
let audioTargets = new Map();
let audioTargetsExpire = 0;
const settingsFile = () => join(app.getPath('userData'), 'settings.json');

function loadSettings() {
  try {
    // A settings file from before the welcome existed means she's been set up already: no welcome for them.
    settings = { ...DEFAULTS, welcomed: true, ...JSON.parse(readFileSync(settingsFile(), 'utf8')) };
  } catch {
    // first run (or an unreadable file): defaults
  }
}

function setSetting(key, value, why = 'choice') {
  settings[key] = value;
  try {
    writeFileSync(settingsFile(), JSON.stringify(settings, null, 2));
  } catch (e) {
    console.warn('Mimi could not save her settings:', e);
  }
  if (key === 'hotkey' || key === 'listenHotkey') registerHotkey();
  if (key === 'startAtLogin') app.setLoginItemSettings({ openAtLogin: value });
  if (key === 'brain' && value === 'local') warmUp();
  if (key === 'updates' && value) checkUpdates();
  if (key === 'screen') place(why);
  if (key === 'noticeApps') {
    winRestarts = 0; // switching it on again is a fresh start
    if (value) watchApps(); else stopWatchingApps();
  }
  if (key === 'noticeWindows' && !value) { windowTargets.clear(); windowTargetsExpire = 0; }
  send('settings', settings);
  panelRefresh(); // an open Settings window shows the change too (it may have come from the tray)
  trayMenu(); // radio marks and the shortcut shown next to "Talk to Mimi"
}

let listenKey = null; // the tap-to-talk shortcut actually registered
function registerHotkey() {
  globalShortcut.unregisterAll();
  hotkey = null;
  listenKey = null;
  if (settings.hotkey !== 'off' && globalShortcut.register(settings.hotkey, summon)) hotkey = settings.hotkey;
  if (settings.listenHotkey !== 'off' && settings.listenHotkey !== settings.hotkey
    && globalShortcut.register(settings.listenHotkey, listenNow)) listenKey = settings.listenHotkey;
}
function listenNow() {
  if (hiddenUntil) setHidden(false); // asking her something ends a hide
  send('listen-once');
}

/** 'CommandOrControl+Shift+Space' → '⌘⇧Space' on a Mac, 'Ctrl+Shift+Space' elsewhere. */
function keyLabel(k) {
  if (process.platform !== 'darwin') return k.replace('CommandOrControl', 'Ctrl');
  const sym = { CommandOrControl: '⌘', Control: '⌃', Alt: '⌥', Shift: '⇧' };
  return k.split('+').map((p) => sym[p] ?? p).join('');
}

function createWindow() {
  const area = herDisplay().workArea; // her screen minus the menu bar / Dock / taskbar
  win = new BrowserWindow({
    ...area,
    transparent: true,
    backgroundColor: '#00000000',
    frame: false,
    hasShadow: false,
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    // Windows: a tool window, which Windows leaves out of Alt+Tab and Task View (skipTaskbar only removes the taskbar
    // button, so her invisible full-screen window still showed there as an empty tile). macOS: see setHiddenInMissionControl.
    ...(process.platform === 'win32' ? { type: 'toolbar' } : {}),
    alwaysOnTop: true,
    acceptFirstMouse: true, // macOS: the first click on her pokes her instead of only focusing the app
    show: false,
    webPreferences: {
      preload: join(here, 'preload.cjs'),
      backgroundThrottling: false, // she lives while other apps have focus
    },
  });
  // Above normal windows, also over full-screen apps and on every Space / virtual desktop.
  win.setAlwaysOnTop(true, 'floating');
  win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  // Her window is an invisible sheet over the whole screen: in Mission Control it showed as a big empty "Mimi" tile.
  if (process.platform === 'darwin') win.setHiddenInMissionControl(true);
  // The window covers the whole screen, so by default every click must fall through to the apps below.
  // `forward` still sends mouse *moves* to the page, so it can tell when the cursor is over her and grab clicks then.
  win.setIgnoreMouseEvents(true, { forward: true });
  win.loadURL(DEV_URL ?? 'app://mimi/index.html');
  win.once('ready-to-show', () => win.showInactive()); // appear without stealing focus from what you're doing
  win.on('blur', () => send('blur'));
  win.on('closed', () => { win = null; });
}

const send = (channel, data) => win?.webContents.send(`mimi:${channel}`, data);
const bounds = () => win?.getBounds() ?? screen.getPrimaryDisplay().workArea;

// --- Screens --------------------------------------------------------------------------------------------------
// Her window covers one screen at a time (a window can't span screens on a Mac with "Displays have separate
// Spaces", the default, and screens with different pixel densities would blur it). She stays on her screen until
// you drag her to another one or pick one (Settings → Movement, tray), and "Call her over" / the summon shortcut
// bring her to the screen your cursor is on. Moving her = moving the window; the page keeps her where she was on
// the desktop, so a drag carries on smoothly across the border.

/** The screen she lives on: the one you picked or dragged her to, else the main screen. */
function herDisplay() {
  const all = screen.getAllDisplays();
  if (settings.screen === 'main') return screen.getPrimaryDisplay();
  return all.find((d) => String(d.id) === settings.screen)
    ?? all.find((d) => settings.screenName && displayName(d) === settings.screenName) // same screen, new id
    ?? screen.getPrimaryDisplay(); // unplugged: back to the main screen
}
const isMain = (d) => d.id === screen.getPrimaryDisplay().id;
const displayName = (d) => (d.internal ? 'Built-in screen' : d.label || `Screen ${d.id}`);
/** Settings and the tray: one choice per screen, main screen first. */
function screenChoices() {
  return [...screen.getAllDisplays()].sort((a, b) => isMain(b) - isMain(a))
    .map((d) => [isMain(d) ? 'main' : String(d.id), displayName(d) + (isMain(d) ? ' (main)' : '')]);
}
/** Move her to display `d`. why: 'drag' (carried or thrown across), 'call' (to your cursor), 'choice'. */
function goToScreen(d, why) {
  settings.screenName = displayName(d);
  setSetting('screen', isMain(d) ? 'main' : String(d.id), why); // saved, so she starts there next time
}
/** Cover her screen and tell her page (with where the window was, so she stays put on the desktop). */
function place(why) {
  if (!win) return;
  const was = win.getBounds(), d = herDisplay(), area = d.workArea;
  win.setBounds(area);
  send('screen', { ...area, was, why, screens: screen.getAllDisplays().map((x) => x.workArea) });
}
// Screens plugged in or out, resolution or Dock changed: cover her screen again (it may be the main one now).
function refit() {
  place('refit');
  panelRefresh();
  trayMenu();
}
// Her page, starting up: where her window is and where all the screens are.
// Her page says when its listeners are ready (also after a dev reload), and gets everything it needs to start. Not on
// did-finish-load: React sets up the listeners a moment later, and anything sent before that was lost.
ipcMain.on('mimi:ready', (e) => {
  if (e.sender !== win?.webContents) return;
  send('settings', settings);
  send('quiet', quietUntil);
  send('focus-timer', focusSessionUntil);
  send('hidden', !!hiddenUntil);
  send('power', power);
  if (!settings.welcomed && !SMOKE) send('welcome'); // first launch: she asks which brain you'd like
});
ipcMain.handle('mimi:screen-now', () => ({ ...bounds(), screens: screen.getAllDisplays().map((x) => x.workArea) }));
// Her page: she was carried or thrown past the edge of her screen. Desktop point → the screen there, if any.
ipcMain.on('mimi:cross', (_e, x, y) => {
  if (!Number.isFinite(x) || !Number.isFinite(y)) return;
  const p = { x: Math.round(x), y: Math.round(y) };
  const d = screen.getDisplayNearestPoint(p);
  const b = d.bounds;
  if (p.x < b.x || p.x >= b.x + b.width || p.y < b.y || p.y >= b.y + b.height) return; // between screens
  if (d.id !== herDisplay().id) goToScreen(d, 'drag');
});
/** "Call her over" / summon: first to the screen your cursor is on. */
function toCursorScreen() {
  const d = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
  if (d.id !== herDisplay().id) goToScreen(d, 'call');
}

// --- Senses -------------------------------------------------------------------------------------------------
// Cursor anywhere on screen, in window coordinates (may be outside the window, e.g. over the menu bar).
let cursor = { x: 0, y: 0 };
let cursorMovedAt = 0;
function watchCursor() {
  setInterval(() => {
    const p = screen.getCursorScreenPoint();
    if (p.x === cursor.x && p.y === cursor.y) return;
    cursor = p;
    cursorMovedAt = Date.now();
    const b = bounds();
    send('cursor', { x: p.x - b.x, y: p.y - b.y });
  }, CURSOR_MS);
}

// Once a second: how long since any input, and how "heads-down" you are.
// Typing rhythm without a keylogger: the OS tells us how long since *any* input (keys, mouse, scroll), and we
// know where the cursor is. Input in the last second while the cursor stood still is almost always the keyboard
// (or a scroll). We never learn which keys, only that some happened. `focus` is a slow average of those seconds:
// ~0 browsing or away, ~1 writing steadily for the last half-minute.
let focus = 0;
const FOCUS_KEEP = 0.93; // per second: about a 15 s memory
function watchActivity() {
  setInterval(() => {
    const idle = powerMonitor.getSystemIdleTime(); // whole seconds
    const keyish = idle === 0 && Date.now() - cursorMovedAt > 1000 && !win?.isFocused(); // talking to her isn't "work"
    focus = focus * FOCUS_KEEP + (keyish ? 1 - FOCUS_KEEP : 0);
    send('activity', { idle, focus: Math.round(focus * 1000) / 1000 });
  }, 1000);
  // Hard signals that you're gone or back, faster and surer than idle time.
  for (const ev of ['lock-screen', 'suspend']) powerMonitor.on(ev, () => send('away', ev));
  for (const ev of ['unlock-screen', 'resume']) powerMonitor.on(ev, () => send('back', ev));
}

// --- Low power (automatic) --------------------------------------------------------------------------------------
// On battery, in macOS Low Power Mode, or when the Mac is running hot, she's drawn less often and at 1x resolution
// (the page's LOW_FPS). No setting: it follows the computer. Windows' battery saver only runs on battery, so
// "on battery" covers it there.
let power = { low: false, why: '' };
let lowPowerMode = false, hot = false;
function checkPower() {
  const why = lowPowerMode ? 'Low Power Mode' : hot ? 'running hot' : powerMonitor.isOnBatteryPower() ? 'on battery' : '';
  if (why === power.why) return;
  power = { low: !!why, why };
  send('power', power);
  panelRefresh();
  if (tray) trayMenu();
}
function watchPower() {
  for (const ev of ['on-battery', 'on-ac']) powerMonitor.on(ev, checkPower);
  // macOS only: 'serious' / 'critical' means the system is already slowing itself down to cool off.
  powerMonitor.on('thermal-state-change', (e) => { hot = ['serious', 'critical'].includes(e?.state ?? e); checkPower(); });
  if (process.platform === 'darwin') {
    // Low Power Mode has no event in Electron: ask pmset (a built-in tool, instant) once a minute.
    const ask = () => execFile('/usr/bin/pmset', ['-g'], (err, out) => {
      lowPowerMode = !err && /lowpowermode\s+1/.test(out);
      checkPower();
    });
    setInterval(ask, 60_000);
    ask();
  }
  checkPower();
}

// --- Her memory ----------------------------------------------------------------------------------------------
// What she remembers about you (src/brain/memory.ts) lives in memory.json next to settings.json: plain JSON you can
// open from the tray, and wipe with "Forget everything". The page owns the contents; this only reads and writes.
const memoryFile = () => join(app.getPath('userData'), 'memory.json');
/**
 * Is this what memory.json should hold? An object with version 1 and, where present, the right kinds of fields.
 * Valid JSON isn't enough: a hand edit that drops "version": 1 (or a file holding just 42) would otherwise load
 * as "empty", and her next save would overwrite everything that was in it.
 */
function looksLikeMemory(d) {
  if (!d || typeof d !== 'object' || Array.isArray(d) || d.version !== 1) return false;
  if (d.name !== undefined && typeof d.name !== 'string') return false;
  return ['facts', 'notes', 'todos', 'reminders', 'quests'].every((k) => d[k] === undefined || Array.isArray(d[k]));
}
ipcMain.handle('mimi:memory-load', () => {
  if (!existsSync(memoryFile())) return null; // nothing remembered yet
  try {
    const data = JSON.parse(readFileSync(memoryFile(), 'utf8'));
    if (looksLikeMemory(data)) return data;
  } catch {
    // unreadable: damaged, or a hand edit with a typo
  }
  // Unreadable or the wrong shape. She starts fresh, but the file is moved aside first: otherwise her first save
  // would overwrite it and whatever it held would be gone for good.
  let kept = join(app.getPath('userData'), 'memory.broken.json');
  if (existsSync(kept)) kept = join(app.getPath('userData'), `memory.broken-${Date.now()}.json`); // never overwrite an earlier one
  try {
    renameSync(memoryFile(), kept);
  } catch {
    return { broken: true, keptAs: null }; // couldn't move it: the page must not save over it either
  }
  return { broken: true, keptAs: kept.split(/[\\/]/).pop() };
});
ipcMain.on('mimi:memory-save', (_e, data) => {
  if (!data || data.version !== 1) return;
  try {
    writeFileSync(`${memoryFile()}.tmp`, JSON.stringify(data, null, 2)); // write then rename: never half a file
    renameSync(`${memoryFile()}.tmp`, memoryFile());
  } catch (e) {
    console.warn('Mimi could not save her memory:', e);
  }
});
async function forgetEverything() {
  const { response } = await dialog.showMessageBox({
    type: 'warning',
    buttons: ['Forget everything', 'Cancel'],
    defaultId: 1,
    cancelId: 1,
    message: 'Make Mimi forget everything?',
    detail: 'Your name, everything you told her, your notes, to-dos, reminders, quests and saved workspaces will be deleted from this computer. This can\'t be undone.',
  });
  if (response !== 0) return;
  try {
    rmSync(memoryFile(), { force: true });
  } catch (e) {
    // e.g. the file is locked: nothing was wiped, so the page isn't told to forget (and keeps not saving over it)
    dialog.showMessageBox({ type: 'error', message: "Mimi's memory file couldn't be deleted.", detail: String(e?.message ?? e) });
    return;
  }
  windowTargets.clear();
  windowTargetsExpire = 0;
  send('memory-wiped');
}
function openMemoryFile() {
  if (!existsSync(memoryFile())) writeFileSync(memoryFile(), JSON.stringify({ version: 1, facts: [], notes: [], todos: [], reminders: [], quests: [] }, null, 2));
  shell.openPath(memoryFile());
}

// --- Her local brain (Ollama) --------------------------------------------------------------------------------
// The page asks, the main process calls Ollama. Only this one endpoint, on this computer: the page can't use it to
// reach anything else. A web page would also hit the browser's cross-origin rules talking to localhost directly.
ipcMain.handle('mimi:ollama', async (_e, body) => {
  if (!body || typeof body.model !== 'string' || !Array.isArray(body.messages)) throw new Error('not a chat request');
  try {
    const r = await net.fetch(`${OLLAMA}/api/chat`, {
      method: 'POST',
      body: JSON.stringify({ ...body, stream: false }),
      signal: AbortSignal.timeout(60_000),
    });
    return await r.json(); // Ollama reports its own problems as { error }
  } catch {
    return { error: 'ollama-unreachable' }; // not installed, or `ollama serve` isn't running
  }
});
ipcMain.handle('mimi:ollama-status', async () => {
  try {
    const tags = await (await net.fetch(`${OLLAMA}/api/tags`, { signal: AbortSignal.timeout(2000) })).json();
    return { running: true, hasModel: (tags.models ?? []).some((m) => m.name === settings.localModel) };
  } catch {
    return { running: false, hasModel: false };
  }
});
// --- First launch: which brain? (her bubble asks; src/companion/Welcome.tsx) -----------------------------------
// The page only names one of three choices; what each does is decided here.
ipcMain.handle('mimi:welcome', (_e, choice) => {
  if (!['cloudflare', 'local', 'tiny'].includes(choice)) return { ok: false };
  let keyWindow = false;
  if (choice !== 'cloudflare') setSetting('brain', choice);
  else if (cfRead()) setSetting('brain', 'cloudflare');
  else { keyFor = 'brain'; openSettings('brain'); keyWindow = true; } // picked once a working key is saved there
  setSetting('welcomed', true);
  return { ok: true, keyWindow };
});
// Ollama's own download page, in your browser: a normal app install, nothing for you to type.
ipcMain.on('mimi:get-ollama', () => shell.openExternal('https://ollama.com/download'));
// Download her model through Ollama (its /api/pull), reporting progress to the page. Only her own model name.
let pulling = null;
ipcMain.handle('mimi:ollama-pull', (e) => {
  pulling ??= (async () => {
    try {
      const res = await net.fetch(`${OLLAMA}/api/pull`, { method: 'POST', body: JSON.stringify({ model: settings.localModel, stream: true }) });
      if (!res.ok || !res.body) return { ok: false, error: `Ollama said ${res.status}` };
      // One JSON object per line. Each layer reports its own total/completed: progress = all of them together.
      const layers = new Map();
      const reader = res.body.getReader(), decoder = new TextDecoder();
      let buffer = '', lastPct = -1;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split('\n');
        buffer = lines.pop();
        for (const line of lines) {
          let m;
          try { m = JSON.parse(line); } catch { continue; }
          if (m.error) return { ok: false, error: String(m.error).slice(0, 120) };
          if (m.digest && m.total) layers.set(m.digest, { total: m.total, completed: m.completed ?? 0 });
          let total = 0, completed = 0;
          for (const l of layers.values()) { total += l.total; completed += l.completed; }
          const pct = total ? Math.floor((completed / total) * 100) : 0;
          if (pct !== lastPct && !e.sender.isDestroyed()) { lastPct = pct; e.sender.send('mimi:pull-progress', pct); }
          if (m.status === 'success') return { ok: true };
        }
      }
      return { ok: false, error: 'the download stopped' };
    } catch {
      return { ok: false, error: "Ollama isn't running" };
    } finally {
      pulling = null;
    }
  })();
  return pulling;
});

/** Load her model into memory ahead of time, so your first message doesn't wait for it (~2–3 s). */
function warmUp() {
  net.fetch(`${OLLAMA}/api/chat`, { method: 'POST', body: JSON.stringify({ model: settings.localModel, messages: [], keep_alive: '30m' }) })
    .catch(() => {}); // no Ollama: she'll fall back to her own brain when you talk to her
}

// --- Which app you're using (opt-in: Settings → Privacy & memory → "Notice which app I'm using") ----------------
// Only the app's NAME and id ("Visual Studio Code", com.microsoft.VSCode), never window titles or contents, and
// only sent to her page, never anywhere else. Sent when it changes.
//   macOS: the built-in `lsappinfo` tool, no permission needed, ~6 ms a check, every 2 s.
//   Windows: one small PowerShell process that reports the foreground window's program as it changes.
let appWatch = null; // { stop() }
let lastApp = '';
let currentApp = null; // { name, id }: what the page gets when it asks (after loading, it may miss the last change)
let winRestarts = 0; // Windows: quick failures in a row of the PowerShell watcher
ipcMain.handle('mimi:app-now', () => (appWatch ? currentApp : null));
function reportApp(name, id) {
  name = (name || '').trim();
  if (!name || /^(electron|mimi)$/i.test(name) || id === 'com.github.Electron') return; // that's her (or the dev shell)
  const key = `${name}|${id}`;
  if (key === lastApp) return;
  lastApp = key;
  currentApp = { name, id };
  send('app', currentApp);
}
/**
 * `lsappinfo info -only name -only bundleid` → [name, bundle id]. Its wording differs between macOS versions:
 * `"Brave Browser" … bundleID="com.brave.Browser"` here, `"LSDisplayName"="Finder"` + `"CFBundleIdentifier"="…"` on
 * others (found by the CI smoke test, which reported the app as "LSDisplayName").
 */
function parseAppInfo(out) {
  const name = out.match(/"(?:LSDisplayName|name)"\s*=\s*"([^"]*)"/i)?.[1] ?? out.match(/^"([^"]+)"(?!\s*=)/m)?.[1];
  const id = out.match(/"?(?:CFBundleIdentifier|bundleID)"?\s*=\s*"([^"]*)"/i)?.[1] ?? '';
  return [name, id];
}

function watchApps() {
  if (appWatch) return;
  if (process.platform === 'darwin') {
    const check = () => execFile('/usr/bin/lsappinfo', ['front'], (e1, asn) => {
      if (e1 || !asn.trim()) return;
      execFile('/usr/bin/lsappinfo', ['info', '-only', 'name', '-only', 'bundleid', asn.trim()], (e2, out) => {
        if (e2) return;
        reportApp(...parseAppInfo(out));
      });
    });
    const timer = setInterval(check, 2000);
    check();
    appWatch = { stop: () => clearInterval(timer) };
  } else if (process.platform === 'win32') {
    const script = `
      [Console]::OutputEncoding = [Text.Encoding]::UTF8
      Add-Type @"
      using System; using System.Runtime.InteropServices;
      public class Fg {
        public delegate bool EnumChildProc(IntPtr h, IntPtr l);
        [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
        [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint p);
        [DllImport("user32.dll")] public static extern bool EnumChildWindows(IntPtr h, EnumChildProc cb, IntPtr l);
        public static uint RealPid(IntPtr h, uint pid) {
          uint found = pid;
          EnumChildWindows(h, delegate(IntPtr child, IntPtr l) {
            uint cp = 0; GetWindowThreadProcessId(child, out cp);
            if (cp != 0 && cp != pid) { found = cp; return false; }
            return true;
          }, IntPtr.Zero);
          return found;
        }
      }
"@
      $last = ''
      while ($true) {
        $h = [Fg]::GetForegroundWindow()
        $p = 0; [void][Fg]::GetWindowThreadProcessId($h, [ref]$p)
        try {
          $pr = Get-Process -Id $p -ErrorAction Stop
          # Store/UWP apps run inside ApplicationFrameHost; resolve the child CoreWindow's process for the real app name.
          if ($pr.ProcessName -eq 'ApplicationFrameHost') {
            $rp = [Fg]::RealPid($h, $p)
            if ($rp -ne $p) { $pr = Get-Process -Id $rp -ErrorAction Stop }
          }
          $id = $pr.ProcessName
          try { $n = $pr.MainModule.FileVersionInfo.FileDescription } catch { $n = '' }
          if (-not $n) { $n = $id }
        } catch { $n = ''; $id = '' }
        $line = "$n|$id"
        if ($line -ne $last) { [Console]::Out.WriteLine($line); [Console]::Out.Flush(); $last = $line }
        Start-Sleep -Milliseconds 1500
      }`;
    const ps = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', script], { windowsHide: true });
    let buf = '';
    ps.stdout.on('data', (d) => {
      buf += d;
      for (let i = buf.indexOf('\n'); i >= 0; i = buf.indexOf('\n')) {
        const [name, id] = buf.slice(0, i).trim().split('|');
        buf = buf.slice(i + 1);
        reportApp(name, id);
      }
    });
    const startedAt = Date.now();
    const handle = { stopped: false, stop: () => { handle.stopped = true; ps.kill(); } };
    appWatch = handle;
    // If PowerShell dies (crash, killed by antivirus, the system closing it), clear the watch so it can be
    // restarted: otherwise appWatch stays set and she silently stops noticing apps until the setting is toggled.
    // Same cleanup for 'exit' and 'error': Node may not send 'exit' after a spawn error (no PowerShell at all), and
    // the check below makes running it twice harmless.
    const gone = () => {
      if (appWatch !== handle || handle.stopped) return; // switched off on purpose, or already cleaned up
      appWatch = null;
      lastApp = '';
      currentApp = null;
      winRestarts = Date.now() - startedAt > 60_000 ? 0 : winRestarts + 1; // a long healthy run resets the count
      if (settings.noticeApps && winRestarts < 5) setTimeout(() => { if (settings.noticeApps) watchApps(); }, 5000);
      else if (winRestarts >= 5) console.warn('Mimi: the app watcher keeps stopping; giving up until the setting is switched on again');
    };
    ps.on('exit', gone);
    ps.on('error', gone);
  }
}
function stopWatchingApps() {
  appWatch?.stop();
  appWatch = null;
  lastApp = '';
  currentApp = null;
  send('app', null); // she forgets what you were using
}

// --- Page → OS ------------------------------------------------------------------------------------------------
ipcMain.on('mimi:clickable', (_e, on) => win?.setIgnoreMouseEvents(!on, { forward: true }));
// --- Her hands: the few things she may do on your computer (src/brain/actions.ts) ---------------------------------
// Checked again here, whatever the page sends: only these types, only plain app names and http(s) addresses, and
// nothing goes through a shell where it can be avoided. Every action is written to actions.log (tray → Her memory).
const ACTIONS = new Set(['open_app', 'open_website', 'web_search', 'play_pause', 'next_track', 'previous_track', 'volume_up', 'volume_down', 'mute', ...SYSTEM_ACTIONS]);
const SAFE_APP = /^[\p{L}\p{N} ._+&'()-]{1,60}$/u; // a name like "Visual Studio Code", never a path or a command
const PRIVATE_BROWSERS = {
  brave: { app: 'Brave Browser', command: 'brave', flag: '--incognito' },
  'brave browser': { app: 'Brave Browser', command: 'brave', flag: '--incognito' },
  chrome: { app: 'Google Chrome', command: 'chrome', flag: '--incognito' },
  'google chrome': { app: 'Google Chrome', command: 'chrome', flag: '--incognito' },
  edge: { app: 'Microsoft Edge', command: 'msedge', flag: '--inprivate' },
  'microsoft edge': { app: 'Microsoft Edge', command: 'msedge', flag: '--inprivate' },
  firefox: { app: 'Firefox', command: 'firefox', flag: '--private-window' },
  'mozilla firefox': { app: 'Firefox', command: 'firefox', flag: '--private-window' },
};
const actionLog = () => join(app.getPath('userData'), 'actions.log');
const run = (file, args) => new Promise((res) => execFile(file, args, { timeout: 8000, windowsHide: true }, (err, out) => res(err ? { error: err } : { out: String(out).trim() })));
const osa = (script) => run('/usr/bin/osascript', ['-e', script]);
// Windows: media and volume are the keyboard's media keys, pressed by a tiny PowerShell snippet (no user input in it).
const psString = (s) => `'${String(s).replace(/'/g, "''")}'`;
const winKey = (vk, times = 1) => run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
  `$k = Add-Type -MemberDefinition '[DllImport("user32.dll")] public static extern void keybd_event(byte v, byte s, uint f, UIntPtr e);' -Name K -Namespace W -PassThru; 1..${times} | % { $k::keybd_event(${vk},0,0,[UIntPtr]::Zero); $k::keybd_event(${vk},0,2,[UIntPtr]::Zero) }`]);
/**
 * Launch a Windows app by human name ("Brave Browser", "Visual Studio Code", "Calculator", "Notepad++").
 * Uses Get-StartApps + shell:AppsFolder\<AppID> (covers both classic Win32 and Store/UWP apps), falling back
 * to App Paths registry entries and PATH commands (e.g. mspaint, cmd, wt). Name travels as a PowerShell literal.
 */
async function winOpenApp(name) {
  const script = `
$raw = ${psString(name)}.Trim()
$low = $raw.ToLowerInvariant()
# Common aliases so macOS-style names ("Brave Browser", "VS Code") match Windows Start Menu names ("Brave", "Visual Studio Code").
$aliases = @{
  'brave browser' = 'brave'; 'google chrome' = 'google chrome'; 'microsoft edge' = 'microsoft edge'
  'vs code' = 'visual studio code'; 'vscode' = 'visual studio code'; 'code' = 'visual studio code'
  'terminal' = 'terminal'; 'windows terminal' = 'terminal'; 'file explorer' = 'file explorer'; 'explorer' = 'file explorer'
}
$target = if ($aliases.ContainsKey($low)) { $aliases[$low] } else { $low }
$clean = { param($s) ($s.ToLowerInvariant() -replace '[^a-z0-9]', '') }
$wantClean = & $clean $target
$rawClean = & $clean $raw
$apps = @(Get-StartApps -ErrorAction SilentlyContinue)
$hit = $apps | Where-Object { $_.Name.ToLowerInvariant() -eq $target -or $_.Name.ToLowerInvariant() -eq $low } | Select-Object -First 1
if (-not $hit) { $hit = $apps | Where-Object { (& $clean $_.Name) -eq $wantClean -or (& $clean $_.Name) -eq $rawClean } | Select-Object -First 1 }
if (-not $hit -and $wantClean.Length -ge 3) { $hit = $apps | Where-Object { $_.Name.ToLowerInvariant().StartsWith($target) } | Select-Object -First 1 }
if (-not $hit -and $wantClean.Length -ge 3) { $hit = $apps | Where-Object { (& $clean $_.Name) -like "*$wantClean*" } | Select-Object -First 1 }
if ($hit -and $hit.AppID) {
  Start-Process 'explorer.exe' -ArgumentList "shell:AppsFolder\\$($hit.AppID)"
  'ok'; exit 0
}
# Fallback: App Paths registry or PATH executable (e.g. notepad, calc, mspaint, cmd, wt).
$exe = if ($low.EndsWith('.exe')) { $low } else { "$low.exe" }
$reg = @("HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\App Paths\\$exe", "HKLM:\\Software\\Microsoft\\Windows\\CurrentVersion\\App Paths\\$exe") |
  ForEach-Object { (Get-ItemProperty -Path $_ -ErrorAction SilentlyContinue).'(default)' } | Where-Object { $_ } | Select-Object -First 1
if ($reg) { Start-Process -FilePath $reg; 'ok'; exit 0 }
$cmd = Get-Command -Name $raw -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
if ($cmd) { Start-Process -FilePath $cmd.Source; 'ok'; exit 0 }
exit 1
`;
  const r = await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script]);
  return r.error || r.out !== 'ok' ? { ok: false, error: `i couldn't find an app called "${name}"` } : { ok: true };
}
/** Launch a Windows browser in private/incognito mode by resolving its registered executable path directly. */
async function winOpenPrivateBrowser(browser) {
  const exe = `${browser.command}.exe`;
  const script = `
$exe = ${psString(exe)}
$flag = ${psString(browser.flag)}
$path = @("HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\App Paths\\$exe", "HKLM:\\Software\\Microsoft\\Windows\\CurrentVersion\\App Paths\\$exe") |
  ForEach-Object { (Get-ItemProperty -Path $_ -ErrorAction SilentlyContinue).'(default)' } | Where-Object { $_ } | Select-Object -First 1
if (-not $path) { $c = Get-Command -Name $exe -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1; if ($c) { $path = $c.Source } }
if (-not $path) { exit 1 }
Start-Process -FilePath $path -ArgumentList $flag
'ok'
`;
  const r = await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script]);
  return r.error || r.out !== 'ok' ? { ok: false, error: `i couldn't open a private window in ${browser.app}` } : { ok: true };
}
// Which music app is running (a plain process check: naming an app in AppleScript fails to even compile when it
// isn't installed, which made "skip" blame permissions when there simply was no Spotify).
const macPlayer = async () => {
  for (const name of ['Spotify', 'Music']) if (!(await run('/usr/bin/pgrep', ['-x', name])).error) return name;
  return null;
};

async function act(a) {
  if (!a || !ACTIONS.has(a.type)) return { ok: false, error: 'not something i can do' };
  const mac = process.platform === 'darwin', win32 = process.platform === 'win32';
  if (SYSTEM_ACTIONS.includes(a.type)) {
    if (a.type === 'quit_app' && !SAFE_APP.test(String(a.target ?? '').trim())) return { ok: false, error: 'that app name looks odd' };
    // Her own app is never quit or hidden: "Mimi" when built, "Electron" while developing.
    return system(a, { me: app.getName(), keep: [app.getName(), 'Electron'], restore: () => win?.showInactive() });
  }
  switch (a.type) {
    case 'open_app': {
      const name = String(a.target ?? '').trim();
      if (!SAFE_APP.test(name)) return { ok: false, error: 'that app name looks odd' };
      if (a.incognito === true) {
        const browserKey = name.toLowerCase();
        const browser = Object.hasOwn(PRIVATE_BROWSERS, browserKey) ? PRIVATE_BROWSERS[browserKey] : null;
        if (!browser) return { ok: false, error: 'private windows work with Brave, Chrome, Edge, or Firefox' };
        if (mac) {
          const r = await run('/usr/bin/open', ['-n', '-a', browser.app, '--args', browser.flag]);
          return r.error ? { ok: false, error: `i couldn't open a private window in ${browser.app}` } : { ok: true };
        }
        if (win32) return winOpenPrivateBrowser(browser);
        return { ok: false, error: "i can't open private browser windows on this system yet" };
      }
      if (mac) { const r = await run('/usr/bin/open', ['-a', name]); return r.error ? { ok: false, error: `i couldn't find an app called "${name}"` } : { ok: true }; }
      if (win32) return winOpenApp(name);
      return { ok: false, error: "i can't open apps on this system yet" };
    }
    case 'open_website':
    case 'web_search': {
      let url;
      try { url = new URL(String(a.url ?? '')); } catch { return { ok: false, error: "that address doesn't look right" }; }
      if (url.protocol !== 'https:' && url.protocol !== 'http:') return { ok: false, error: 'only web addresses' };
      await shell.openExternal(url.toString());
      return { ok: true };
    }
    case 'play_pause': case 'next_track': case 'previous_track': {
      if (mac) {
        const player = await macPlayer();
        if (!player) return { ok: false, error: "i don't see Spotify or Music open" };
        const cmd = { play_pause: 'playpause', next_track: 'next track', previous_track: 'previous track' }[a.type];
        const r = await osa(`tell application "${player}" to ${cmd}`); // player is one of two fixed names
        if (r.error) return { ok: false, error: `${player} didn't let me (System Settings → Privacy & Security → Automation)` };
        return { ok: true, info: player };
      }
      if (win32) { const r = await winKey({ play_pause: '0xB3', next_track: '0xB0', previous_track: '0xB1' }[a.type]); return r.error ? { ok: false, error: "that didn't work" } : { ok: true }; }
      return { ok: false, error: "i can't control music on this system yet" };
    }
    case 'volume_up': case 'volume_down': case 'mute': {
      if (mac) {
        const script = a.type === 'mute'
          ? 'set m to output muted of (get volume settings)\nset volume output muted (not m)\nreturn (not m) as text'
          : `set v to output volume of (get volume settings)\nset volume output volume (v ${a.type === 'volume_up' ? '+' : '-'} 12)\nreturn (output volume of (get volume settings)) as text`;
        const r = await osa(script);
        return r.error ? { ok: false, error: "that didn't work" } : { ok: true, info: r.out };
      }
      if (win32) { const r = await winKey({ volume_up: '0xAF', volume_down: '0xAE', mute: '0xAD' }[a.type], a.type === 'mute' ? 1 : 5); return r.error ? { ok: false, error: "that didn't work" } : { ok: true }; }
      return { ok: false, error: "i can't change the volume on this system yet" };
    }
  }
  return { ok: false, error: 'not something i can do' };
}
ipcMain.handle('mimi:act', async (_e, a) => {
  const result = await act(a).catch((e) => ({ ok: false, error: String(e?.message ?? e) }));
  try {
    appendFileSync(actionLog(), `${new Date().toISOString()}  ${a?.type ?? '?'}${a?.target ? ` "${a.target}"` : ''}  ${result.ok ? 'done' : `failed: ${result.error}`}\n`);
  } catch { /* the log is a courtesy; never block the action on it */ }
  return result;
});
ipcMain.handle('mimi:app-windows', async () => {
  if (!settings.noticeWindows) return { ok: false, error: 'window access is off' };
  windowTargets.clear();
  windowTargetsExpire = 0;
  const result = await listAppWindows().catch((e) => ({ ok: false, error: String(e?.message ?? e) }));
  if (!settings.noticeWindows) return { ok: false, error: 'window access is off' };
  if (!result.ok) return result;
  windowTargetsExpire = Date.now() + 60_000;
  const windows = result.windows.flatMap((w) => {
    if (typeof w.appId !== 'string' || typeof w.appName !== 'string' || typeof w.title !== 'string'
      || typeof w.handle !== 'number' || !w.appId || !w.appName || !w.title
      || w.appId.length > 200 || w.appName.length > 100 || w.title.length > 500) return [];
    const id = randomUUID();
    windowTargets.set(id, { appId: w.appId, appName: w.appName, title: w.title, handle: w.handle, index: w.index });
    return [{ id, appId: w.appId, appName: w.appName, title: w.title }];
  });
  return { ok: true, windows };
});
ipcMain.handle('mimi:focus-window', async (_e, id) => {
  if (!settings.noticeWindows) return { ok: false, error: 'window access is off' };
  if (Date.now() > windowTargetsExpire) { windowTargets.clear(); windowTargetsExpire = 0; }
  if (typeof id !== 'string') return { ok: false, error: 'choose a window from the list first' };
  const target = windowTargets.get(id);
  if (!target) return { ok: false, error: 'that window choice has expired; ask me to start the work session again' };
  const result = await focusAppWindow(target).catch((e) => ({ ok: false, error: String(e?.message ?? e) }));
  windowTargets.clear();
  windowTargetsExpire = 0;
  return result;
});
// Audio devices (speakers / headphones / mics): raw OS device IDs stay in main behind short-lived UUIDs.
ipcMain.handle('mimi:audio-devices', async () => {
  audioTargets.clear();
  audioTargetsExpire = 0;
  const result = await listAudioDevices().catch((e) => ({ ok: false, error: String(e?.message ?? e) }));
  if (!result.ok) return result;
  audioTargetsExpire = Date.now() + 120_000;
  const devices = (result.devices ?? []).flatMap((d) => {
    if (typeof d.id !== 'string' || typeof d.name !== 'string' || (d.kind !== 'output' && d.kind !== 'input')) return [];
    const token = randomUUID();
    audioTargets.set(token, { id: d.id, name: d.name, kind: d.kind });
    return [{ id: token, name: d.name, kind: d.kind, isDefault: !!d.isDefault, hint: typeof d.hint === 'string' ? d.hint : '' }];
  });
  return { ok: true, devices };
});
ipcMain.handle('mimi:audio-switch', async (_e, id) => {
  if (Date.now() > audioTargetsExpire) { audioTargets.clear(); audioTargetsExpire = 0; }
  if (typeof id !== 'string') return { ok: false, error: 'choose a device from the list first' };
  const target = audioTargets.get(id);
  if (!target) return { ok: false, error: 'that audio list expired; ask me again' };
  const result = await setAudioDevice(target).catch((e) => ({ ok: false, error: String(e?.message ?? e) }));
  logAction(`switch_${target.kind === 'input' ? 'mic' : 'speaker'} "${target.name}"  ${result.ok ? 'done' : `failed: ${result.error}`}`);
  if (result.ok) {
    audioTargets.clear();
    audioTargetsExpire = 0;
  }
  return result;
});
// Finding your files (electron/files.js): the page sends a query (never a sentence or a path); she lists up to 5
// matches. Open / show take the number of a file in that list. Logged like her other actions.
const logAction = (line) => { try { appendFileSync(actionLog(), `${new Date().toISOString()}  ${line}\n`); } catch { /* a courtesy */ } };
ipcMain.handle('mimi:find-files', async (_e, q) => {
  const r = await files.findFiles(q).catch((e) => ({ error: String(e?.message ?? e) }));
  const c = files.checkQuery(q);
  logAction(`find_file ${JSON.stringify(c?.words ?? [])} ${c?.kind ?? '?'}${c?.from ? ` ${c.from}d` : ''}  ${r.error ? `failed: ${r.error}` : `${r.total} found`}`);
  return r;
});
// "open downloads": one of the standard folders, by name from this list only (the system knows where they are).
const KNOWN_FOLDERS = ['home', 'desktop', 'documents', 'downloads', 'pictures', 'music', 'videos'];
ipcMain.handle('mimi:open-known-folder', async (_e, name) => {
  if (!KNOWN_FOLDERS.includes(name)) return { ok: false, error: "i don't know that folder" };
  const err = await shell.openPath(app.getPath(name));
  logAction(`open_folder ${name}  ${err ? `failed: ${err}` : 'done'}`);
  return err ? { ok: false, error: err } : { ok: true };
});
ipcMain.handle('mimi:file-open', async (_e, n, how) => {
  const path = files.pick(n);
  if (!path) return { ok: false, error: 'that file is no longer in the list' };
  // Programs and scripts are never run from her list: they're shown in their folder instead.
  if (how === 'show' || files.runsSomething(path)) {
    shell.showItemInFolder(path);
    logAction(`show_file  done`);
    return { ok: true, shown: true };
  }
  const err = await shell.openPath(path);
  logAction(`open_file  ${err ? `failed: ${err}` : 'done'}`);
  return err ? { ok: false, error: err } : { ok: true };
});
// "Yes, open it": remembered, so she doesn't ask about that app or site again.
ipcMain.on('mimi:allow', (_e, key) => {
  if (typeof key !== 'string' || !/^(app|site):[^\n]{1,80}$/.test(key) || settings.allowed.includes(key)) return;
  setSetting('allowed', [...settings.allowed, key]);
});

// --- Her ears: offline speech recognition (Vosk) --------------------------------------------------------------
// The model (~40 MB, English) is downloaded once, from the Vosk project itself, when you first use voice: the
// official .zip, repacked here as the .tar.gz that vosk-browser loads (system tools: ditto/tar on a Mac, tar.exe on
// Windows 10+). It lives in her data folder; the page gets the bytes over IPC, so no server or web origin is involved.
// Nothing she hears is saved or sent anywhere: recognition runs in her page.
const VOICE_MODEL = { name: 'vosk-model-small-en-us-0.15', url: 'https://alphacephei.com/vosk/models/vosk-model-small-en-us-0.15.zip' };
const voiceDir = () => join(app.getPath('userData'), 'voice');
const voiceModel = () => join(voiceDir(), 'model.tar.gz');
ipcMain.handle('mimi:voice-status', () => ({ ready: existsSync(voiceModel()) }));
ipcMain.handle('mimi:voice-read', () => readFileSync(voiceModel()));
let downloading = null;
ipcMain.handle('mimi:voice-download', () => (downloading ??= downloadVoiceModel().finally(() => { downloading = null; })));
async function downloadVoiceModel() {
  if (existsSync(voiceModel())) return { ok: true };
  const dir = voiceDir(), zip = join(dir, 'model.zip'), work = join(dir, 'unpack');
  try {
    mkdirSync(dir, { recursive: true });
    rmSync(work, { recursive: true, force: true });
    const res = await net.fetch(VOICE_MODEL.url);
    if (!res.ok || !res.body) throw new Error(`download failed (${res.status})`);
    const total = Number(res.headers.get('content-length')) || 0;
    const out = createWriteStream(zip);
    let got = 0, lastPct = -1;
    for await (const chunk of res.body) {
      out.write(chunk);
      got += chunk.length;
      const pct = total ? Math.floor((got / total) * 100) : 0;
      if (pct !== lastPct) { lastPct = pct; send('voice-progress', pct); }
    }
    await new Promise((r, j) => out.end((e) => (e ? j(e) : r())));
    mkdirSync(work);
    const unzip = process.platform === 'darwin' ? await run('/usr/bin/ditto', ['-x', '-k', zip, work]) : await run('tar', ['-xf', zip, '-C', work]);
    if (unzip.error) throw new Error('could not unpack the model');
    renameSync(join(work, VOICE_MODEL.name), join(work, 'model')); // vosk-browser expects a folder called "model"
    const pack = await run('tar', ['-czf', `${voiceModel()}.tmp`, '-C', work, 'model']);
    if (pack.error) throw new Error('could not repack the model');
    renameSync(`${voiceModel()}.tmp`, voiceModel());
    return { ok: true, mb: Math.round(statSync(voiceModel()).size / 1e6) };
  } catch (e) {
    return { ok: false, error: String(e?.message ?? e) };
  } finally {
    rmSync(zip, { force: true });
    rmSync(work, { recursive: true, force: true });
  }
}
// macOS asks once ("Mimi would like to access the microphone"); the answer lives in System Settings.
ipcMain.handle('mimi:mic-access', async () => (process.platform === 'darwin' ? systemPreferences.askForMediaAccess('microphone') : true));

// --- Cloudflare Workers AI (optional hearing) -------------------------------------------------------------------
// Your own Cloudflare account and token, typed into Settings → Brain (the settings window), never in the
// code. Stored encrypted with the OS keychain (safeStorage) in her data folder, used only here in the main process:
// the page never sees it. Only the sentence after "mimi" (or a tap-to-talk sentence) is sent, never the listening.
const CF_MODEL = '@cf/openai/whisper-large-v3-turbo';
// Words she hears a lot, as context for Whisper: it then prefers "Spotify" over "spot if I".
const CF_PROMPT = 'Mimi, open Spotify. Open Figma. Go to YouTube. Pause the music, skip this song, louder, mute. How much battery do I have? Remind me in 20 minutes. Add coffee beans to my list.';
const cfFile = () => join(app.getPath('userData'), 'cloudflare.key');
function cfRead() {
  try {
    if (!existsSync(cfFile()) || !safeStorage.isEncryptionAvailable()) return null;
    return JSON.parse(safeStorage.decryptString(readFileSync(cfFile())));
  } catch {
    return null; // unreadable (e.g. copied from another computer): as if no key
  }
}
/** A tiny 16 kHz mono 16-bit WAV of silence, to check a key with one real (very cheap) call. */
function silentWav(ms = 500) {
  const n = Math.round(16 * ms), b = Buffer.alloc(44 + n * 2);
  b.write('RIFF', 0); b.writeUInt32LE(36 + n * 2, 4); b.write('WAVE', 8); b.write('fmt ', 12); b.writeUInt32LE(16, 16);
  b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(16000, 24); b.writeUInt32LE(32000, 28); b.writeUInt16LE(2, 32);
  b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(n * 2, 40);
  return b;
}
// The models she may call with your key: Whisper for hearing, one chat model for her brain. Nothing else.
const CF_BRAIN = '@cf/meta/llama-3.3-70b-instruct-fp8-fast';
const CF_MODELS = new Set([CF_MODEL, CF_BRAIN]);
async function cfRun({ accountId, token }, model, input) {
  if (!CF_MODELS.has(model)) throw new Error('not a model she uses');
  const res = await net.fetch(`https://api.cloudflare.com/client/v4/accounts/${accountId}/ai/run/${model}`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
    signal: AbortSignal.timeout(30_000),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok || body.success === false) {
    const why = body.errors?.[0]?.message ?? `HTTP ${res.status}`;
    throw new Error(res.status === 401 || res.status === 403 ? `the token was refused (${why}): it needs Workers AI permission` : why);
  }
  return body.result ?? body; // the docs don't show the REST envelope for every model: take either
}
async function cfWhisper(key, wavBase64, extra = {}) {
  const r = await cfRun(key, CF_MODEL, { audio: wavBase64, language: 'en', ...extra });
  return String(r?.text ?? '').trim();
}
ipcMain.handle('mimi:cf-status', () => { const k = cfRead(); return { saved: !!k, accountId: k?.accountId ?? '' }; });
ipcMain.handle('mimi:cf-save', async (_e, { accountId, token } = {}) => {
  accountId = String(accountId ?? '').trim(); token = String(token ?? '').trim();
  if (!/^[0-9a-f]{32}$/i.test(accountId)) return { ok: false, error: 'the account ID is 32 letters and numbers (Cloudflare dashboard → Workers AI)' };
  if (!/^[\w-]{20,}$/.test(token)) return { ok: false, error: "that token doesn't look right" };
  if (!safeStorage.isEncryptionAvailable()) return { ok: false, error: "this computer can't store it encrypted, so it isn't saved" };
  try {
    await cfWhisper({ accountId, token }, silentWav().toString('base64')); // proves the account, token and permission
  } catch (e) {
    return { ok: false, error: String(e?.message ?? e) };
  }
  writeFileSync(cfFile(), safeStorage.encryptString(JSON.stringify({ accountId, token })));
  if (keyFor) setSetting(keyFor, 'cloudflare'); // you picked Cloudflare at the welcome before there was a key
  keyFor = null;
  panelRefresh();
  trayMenu();
  return { ok: true };
});
ipcMain.handle('mimi:cf-remove', () => {
  rmSync(cfFile(), { force: true });
  if (settings.hearing === 'cloudflare') setSetting('hearing', 'local');
  if (settings.brain === 'cloudflare') setSetting('brain', 'local');
  panelRefresh();
  trayMenu();
  return true;
});
// Her Cloudflare brain: one chat call (her reply, her "what should I keep?" form, or an opener), body built by the page.
ipcMain.handle('mimi:cf-chat', async (_e, input) => {
  const key = cfRead();
  if (!key) throw new Error('no Cloudflare key saved');
  if (!input || !Array.isArray(input.messages) || JSON.stringify(input).length > 200_000) throw new Error('not a chat request');
  return cfRun(key, CF_BRAIN, input);
});
// The same, streamed: Cloudflare sends the reply as server-sent events ("data: {...}" lines) while the model writes,
// and each piece goes to the page at once (`cf-chunk`), so her first words show in about a second instead of after
// the whole reply. Resolves with the full text. Workers AI sends `response` pieces; OpenAI-style `choices[].delta`
// is read too, in case a model answers in that shape.
ipcMain.handle('mimi:cf-chat-stream', async (e, { id, input } = {}) => {
  const key = cfRead();
  if (!key) throw new Error('no Cloudflare key saved');
  if (!input || !Array.isArray(input.messages) || JSON.stringify(input).length > 200_000) throw new Error('not a chat request');
  const res = await net.fetch(`https://api.cloudflare.com/client/v4/accounts/${key.accountId}/ai/run/${CF_BRAIN}`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${key.token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...input, stream: true }),
    signal: AbortSignal.timeout(30_000),
  });
  if (!res.ok || !res.body) {
    const body = await res.json().catch(() => ({}));
    const why = body.errors?.[0]?.message ?? `HTTP ${res.status}`;
    throw new Error(res.status === 401 || res.status === 403 ? `the token was refused (${why}): it needs Workers AI permission` : why);
  }
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '', text = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split('\n');
    buffer = lines.pop(); // the last line may be cut in half: keep it for the next piece
    for (const line of lines) {
      if (!line.startsWith('data:')) continue;
      const data = line.slice(5).trim();
      if (!data || data === '[DONE]') continue;
      let piece = '';
      try {
        const o = JSON.parse(data);
        piece = typeof o.response === 'string' ? o.response : (o.choices?.[0]?.delta?.content ?? '');
      } catch { continue; }
      if (!piece) continue;
      text += piece;
      if (!e.sender.isDestroyed()) e.sender.send('mimi:cf-chunk', { id, text });
    }
  }
  return text;
});
ipcMain.handle('mimi:cf-transcribe', async (_e, wavBase64) => {
  const key = cfRead();
  if (!key) throw new Error('no Cloudflare key saved');
  if (typeof wavBase64 !== 'string' || wavBase64.length > 8_000_000) throw new Error('not audio');
  return cfWhisper(key, wavBase64, { vad_filter: true, initial_prompt: CF_PROMPT });
});
// --- Settings window (src/settings/, its own page in the Vite build) ------------------------------------------
// One window, reused. Its preload (settings-preload.cjs) can only read the settings, change them through panel:set
// (checked against the lists above), and use the Cloudflare / Ollama / memory helpers that already exist here.
let panelWin = null;
let keyFor = null; // 'brain' or 'hearing': picked by itself once a working Cloudflare key is saved (first-launch welcome)
function openSettings(section = '') {
  if (panelWin) {
    if (section) panelWin.webContents.send('panel:goto', section);
    panelWin.show();
    panelWin.focus();
    return;
  }
  panelWin = new BrowserWindow({
    width: 700, height: 520, minWidth: 600, minHeight: 440, title: 'Mimi Settings', show: false,
    maximizable: false, fullscreenable: false,
    webPreferences: { preload: join(here, 'settings-preload.cjs') },
  });
  panelWin.removeMenu();
  const page = `settings.html${section ? `#${section}` : ''}`;
  panelWin.loadURL(DEV_URL ? new URL(page, DEV_URL).href : `app://mimi/${page}`);
  panelWin.webContents.setWindowOpenHandler(() => ({ action: 'deny' })); // links go through panel:open instead
  panelWin.webContents.on('will-navigate', (e) => e.preventDefault());
  panelWin.once('ready-to-show', () => panelWin?.show());
  if (process.platform === 'darwin') app.focus({ steal: true });
  panelWin.on('closed', () => { panelWin = null; keyFor = null; });
}
/** Everything the Settings window shows. */
function panelState() {
  const k = cfRead();
  const keys = (list) => list.map((value) => ({ value, label: keyLabel(value) }));
  return {
    settings, choices: { ...CHOICES, screen: screenChoices() }, hotkeys: keys(HOTKEYS), listenKeys: keys(LISTEN_KEYS),
    taken: { summon: settings.hotkey !== 'off' && !hotkey, talk: settings.listenHotkey !== 'off' && !listenKey },
    power, cf: { saved: !!k, accountId: k?.accountId ?? '' },
    packaged: app.isPackaged, version: app.getVersion(), platform: process.platform, lab: LAB_LIVE,
    update: { ...update, updatable: updates.updatable() },
  };
}
function panelRefresh() {
  if (panelWin && !panelWin.webContents.isDestroyed()) panelWin.webContents.send('panel:state', panelState());
}
ipcMain.handle('panel:get', () => panelState());
ipcMain.handle('panel:set', (_e, key, value) => {
  const allowed = (key in CHOICES && CHOICES[key].some(([v]) => v === value))
    || (TOGGLES.includes(key) && typeof value === 'boolean')
    || (key === 'hotkey' && (HOTKEYS.includes(value) || value === 'off'))
    || (key === 'listenHotkey' && (LISTEN_KEYS.includes(value) || value === 'off'))
    || (key === 'screen' && screenChoices().some(([v]) => v === value));
  if (!allowed) return false;
  if ((key === 'brain' || key === 'hearing') && value === 'cloudflare' && !cfRead()) return false; // add a key first
  if (key === 'startAtLogin' && !app.isPackaged) return false; // in dev it would register the bare Electron binary
  if (key === 'screen') {
    const d = screen.getAllDisplays().find((x) => (value === 'main' ? isMain(x) : String(x.id) === value));
    if (d) goToScreen(d, 'choice');
    return true;
  }
  setSetting(key, value);
  return true;
});
/** Forget one app/site she may open ("app:spotify"), or all of them (no key). */
ipcMain.handle('panel:forget-allowed', (_e, key) => {
  setSetting('allowed', typeof key === 'string' ? settings.allowed.filter((k) => k !== key) : []);
  return true;
});
ipcMain.handle('panel:update-check', () => checkUpdates(true));
ipcMain.on('panel:update-start', () => offerUpdate(true));
const LAB = 'https://mimi.mauveine.tech';
// Her website isn't live yet: the links stay hidden until it is (then set this to true).
const LAB_LIVE = false;
ipcMain.on('panel:open', (_e, what) => {
  if (what === 'memory') openMemoryFile();
  else if (what === 'log') openActionLog();
  else if (what === 'forget') forgetEverything();
  else if (what === 'lab' && LAB_LIVE) shell.openExternal(LAB);
});
function openActionLog() {
  if (!existsSync(actionLog())) writeFileSync(actionLog(), '');
  shell.openPath(actionLog());
}

// --- Updates --------------------------------------------------------------------------------------------------
// The checking, downloading and installing is in electron/updates.js. Here: when to check, and telling her, the
// tray and Settings. She offers a new version once per launch; "later" waits until the next start (or the tray).
let update = { state: 'idle', version: null, page: null, pct: 0, error: '' }; // state: idle|checking|none|available|downloading|error
let updateLater = null; // the version you said "later" to (this launch)
let updating = null; // the running install, so a second click doesn't start another
function setUpdate(next) {
  update = { ...update, ...next };
  panelRefresh();
  trayMenu();
}
/** Looks for a newer version. `manual` (Settings → Check now) always reports back and doesn't pop up on her. */
async function checkUpdates(manual = false) {
  if (!updates.updatable() || update.state === 'checking' || update.state === 'downloading') return update;
  setUpdate({ state: 'checking', error: '' });
  try {
    const found = await updates.check();
    setUpdate(found ? { state: 'available', ...found } : { state: 'none', version: null, page: null });
    if (found && !manual && updateLater !== found.version) send('update', { version: found.version });
  } catch (e) {
    setUpdate({ state: 'error', error: String(e?.message ?? e) }); // offline etc.: try again at the next check
  }
  return update;
}
/** Shows her offer; `start` (tray, Settings) means you already said yes: she starts right away. */
function offerUpdate(start = false) {
  if (!update.version) return;
  if (hiddenUntil) setHidden(false);
  send('update', { version: update.version, start });
}
ipcMain.on('mimi:update-later', () => { updateLater = update.version; });
ipcMain.handle('mimi:update-start', () => (updating ??= (async () => {
  setUpdate({ state: 'downloading', pct: 0 });
  let shown = -1;
  const r = await updates.install((pct) => {
    send('update-progress', pct);
    if (pct - shown >= 5 || pct === 100) { shown = pct; setUpdate({ pct }); } // Settings doesn't need every percent
  });
  // Still here: it didn't install. manual = she opened the download page instead (macOS, see updates.js).
  setUpdate(r.manual ? { state: 'available' } : { state: 'error', error: r.error ?? 'something went wrong' });
  return r;
})().finally(() => { updating = null; })));

// --- Quiet / hide for an hour (tray) --------------------------------------------------------------------------
// For calls, screen sharing and presenting: things she can't detect on her own (a call in a browser looks like
// browsing). Kept here, not in settings: pauses shouldn't survive a restart.
const HOUR = 60 * 60_000;
const MINUTE = 60_000;
let quietUntil = 0, focusSessionUntil = 0, hiddenUntil = 0, quietTimer = null, hideTimer = null;
const until = (t) => new Date(t).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });

/** Quiet: she stays visible but doesn't start conversations, wander or fly over; reminders still show, in place. */
function setQuiet(on, duration = HOUR, focusSession = false) {
  clearTimeout(quietTimer);
  quietUntil = on ? Date.now() + duration : 0;
  focusSessionUntil = on && focusSession ? quietUntil : 0;
  if (on) quietTimer = setTimeout(() => {
    setQuiet(false);
    if (focusSession) send('focus-ended');
  }, duration);
  send('quiet', quietUntil);
  send('focus-timer', focusSessionUntil);
  trayMenu();
}

ipcMain.handle('mimi:focus-session', (e, minutes) => {
  if (e.sender !== win?.webContents) return { ok: false, error: 'focus sessions are unavailable' };
  if (!Number.isInteger(minutes) || minutes < 1 || minutes > 240) {
    return { ok: false, error: 'focus sessions must be between 1 and 240 minutes' };
  }
  setQuiet(true, minutes * MINUTE, true);
  return { ok: true, until: quietUntil };
});

ipcMain.handle('mimi:focus-session-stop', (e) => {
  if (e.sender !== win?.webContents) return { ok: false, error: 'focus sessions are unavailable' };
  if (!focusSessionUntil) return { ok: false, error: 'there is no focus session to end' };
  setQuiet(false);
  return { ok: true };
});

/** Hidden: her window is gone (and stops drawing). She comes back early for a reminder or when you call her. */
function setHidden(on) {
  clearTimeout(hideTimer);
  hiddenUntil = on ? Date.now() + HOUR : 0;
  if (on) {
    hideTimer = setTimeout(() => setHidden(false), HOUR);
    win?.hide();
  } else {
    win?.showInactive(); // back without stealing focus from what you're doing
  }
  send('hidden', !!on); // her ears stop listening while she's hidden
  trayMenu();
}
ipcMain.on('mimi:show-now', () => { if (hiddenUntil) setHidden(false); }); // a reminder is due
// Dev only (npm run dev): the same actions as the tray items, for testing without clicking the menu bar.
ipcMain.handle('mimi:dev', (_e, cmd) => {
  if (!DEV_URL) return null;
  if (cmd === 'quiet-on') setQuiet(true);
  if (cmd === 'quiet-off') setQuiet(false);
  if (cmd === 'hide') setHidden(true);
  if (cmd === 'show') setHidden(false);
  if (cmd === 'settings' || cmd === 'cf-key') openSettings(cmd === 'cf-key' ? 'brain' : '');
  if (cmd === 'welcome') send('welcome'); // see the first-launch welcome again (doesn't reset your choice)
  if (cmd === 'come') callOver(); // "Call her over" (to the screen your cursor is on)
  if (cmd === 'update') send('update', { version: '9.9.9' }); // see her update offer ("update" then fails: nothing found)
  return { quietUntil, hiddenUntil, visible: !!win?.isVisible(), menu: lastMenu?.items.slice(0, 4).map((i) => i.label) };
});

/** Summon shortcut / "Talk to Mimi": wanting to talk ends a hide. */
function summon() {
  if (hiddenUntil) setHidden(false);
  toCursorScreen();
  send('summon');
}
function callOver() {
  if (hiddenUntil) setHidden(false);
  toCursorScreen();
  send('come');
}

ipcMain.on('mimi:focus', () => {
  if (!win) return;
  if (process.platform === 'darwin') app.focus({ steal: true }); // she's a menu-bar app: take the keyboard explicitly
  win.focus();
});
// Give the keyboard back to whatever you were using. On macOS, hiding the app re-activates the previous one;
// showing the window again (without focus) brings her straight back.
ipcMain.on('mimi:release', () => {
  if (!win?.isFocused()) return;
  if (process.platform === 'darwin') {
    app.hide();
    setTimeout(() => win?.showInactive(), 30);
  } else win.blur();
});

// --- Tray / hotkey --------------------------------------------------------------------------------------------
// A tiny Mimi head drawn in code (no image file): rounded head, visor slot cut out, two ear stubs.
// On macOS it's a "template" image, so the menu bar tints it for light/dark mode by itself. Windows doesn't tint tray
// icons: there she's drawn white on a dark taskbar and black on a light one, and redrawn when you switch.
function trayIcon() {
  const ink = process.platform === 'win32' && nativeTheme.shouldUseDarkColorsForSystemIntegratedUI ? 255 : 0;
  const S = 32; // drawn at 2x, shown at 16 pt
  const px = Buffer.alloc(S * S * 4);
  const inRound = (x, y, x0, y0, x1, y1, r) => {
    const cx = Math.min(Math.max(x, x0 + r), x1 - r), cy = Math.min(Math.max(y, y0 + r), y1 - r);
    return (x - cx) ** 2 + (y - cy) ** 2 <= r * r && x >= x0 && x <= x1 && y >= y0 && y <= y1;
  };
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const head = inRound(x + 0.5, y + 0.5, 5, 7, 27, 27, 8);
    const ears = inRound(x + 0.5, y + 0.5, 7, 2, 12, 10, 2.5) || inRound(x + 0.5, y + 0.5, 20, 2, 25, 10, 2.5);
    const visor = inRound(x + 0.5, y + 0.5, 9, 13, 23, 20, 3.5);
    const on = (head || ears) && !visor;
    const i = (y * S + x) * 4; // BGRA
    px[i] = px[i + 1] = px[i + 2] = ink;
    px[i + 3] = on ? 255 : 0;
  }
  const img = nativeImage.createFromBitmap(px, { width: S, height: S, scaleFactor: 2 });
  if (process.platform === 'darwin') img.setTemplateImage(true);
  return img;
}

function trayMenu() {
  // Everyday actions and two quick toggles; every other setting is in the Settings window.
  tray.setContextMenu(lastMenu = Menu.buildFromTemplate([
    { label: 'Talk to Mimi', accelerator: hotkey ?? undefined, registerAccelerator: false, click: summon },
    { label: 'Call her over', click: callOver },
    { label: 'Talk to her (voice)', accelerator: listenKey ?? undefined, registerAccelerator: false, click: listenNow },
    quietUntil
      ? { label: `Quiet until ${until(quietUntil)} · end now`, click: () => setQuiet(false) }
      : { label: 'Quiet for 1 hour', click: () => setQuiet(true) },
    hiddenUntil
      ? { label: `Hidden until ${until(hiddenUntil)} · show now`, click: () => setHidden(false) }
      : { label: 'Hide for 1 hour', click: () => setHidden(true) },
    { type: 'separator' },
    { label: 'Stay put', type: 'checkbox', checked: settings.stayPut, click: (i) => setSetting('stayPut', i.checked) },
    { label: 'Pixel style', type: 'checkbox', checked: settings.style === 'pixel', click: (i) => setSetting('style', i.checked ? 'pixel' : '3d') },
    ...(screen.getAllDisplays().length > 1 ? [{
      label: 'Move her to', submenu: screen.getAllDisplays().map((d) => ({
        label: displayName(d) + (isMain(d) ? ' (main)' : ''), type: 'radio', checked: d.id === herDisplay().id, click: () => goToScreen(d, 'choice'),
      })),
    }] : []),
    { type: 'separator' },
    ...(update.version && update.state !== 'downloading' ? [{ label: `Update to v${update.version}…`, click: () => offerUpdate(true) }] : []),
    { label: 'Settings…', accelerator: 'CommandOrControl+,', registerAccelerator: false, click: () => openSettings() },
    ...(LAB_LIVE ? [{ label: 'Open her lab', click: () => shell.openExternal(LAB) }] : []),
    ...(DEV_URL ? [{ label: 'Inspect (dev)', click: () => win?.webContents.openDevTools({ mode: 'detach' }) }] : []),
    { type: 'separator' },
    { label: 'Goodbye, Mimi', click: () => app.quit() },
  ]));
}

app.whenReady().then(() => {
  // Built version: serve dist/ under app://mimi/, refusing anything outside it.
  protocol.handle('app', (req) => {
    const file = normalize(join(DIST, decodeURIComponent(new URL(req.url).pathname)));
    if (!file.startsWith(DIST + sep)) return new Response('no', { status: 403 });
    return net.fetch(pathToFileURL(file).href);
  });
  if (process.platform === 'darwin') app.dock?.hide(); // a companion, not an app you switch to
  // Her page may use the microphone (her ears) and nothing else: no camera, no screen capture, no other permission.
  session.defaultSession.setPermissionRequestHandler((_wc, permission, done, details) =>
    done(permission === 'media' && (details.mediaTypes ?? []).every((t) => t === 'audio')));
  session.defaultSession.setPermissionCheckHandler((_wc, permission) => permission === 'media');
  loadSettings();
  createWindow();
  watchCursor();
  watchActivity();
  watchPower();
  screen.on('display-metrics-changed', refit);
  screen.on('display-added', refit);
  screen.on('display-removed', refit);

  registerHotkey();
  if (settings.brain === 'local') warmUp();
  if (settings.noticeApps) watchApps();
  tray = new Tray(trayIcon());
  tray.setToolTip('Mimi');
  if (process.platform === 'win32') nativeTheme.on('updated', () => tray?.setImage(trayIcon())); // taskbar light/dark
  trayMenu();
  if (SMOKE) smokeTest();
  else {
    updates.cleanup(); // what the last update left behind (macOS)
    setTimeout(() => settings.updates && checkUpdates(), 30_000); // not in the first moments: let her settle in
    setInterval(() => settings.updates && checkUpdates(), 6 * HOUR);
  }
});

/**
 * CI smoke test: does the built app start, draw her and run this system's own pieces? Writes a JSON report to
 * MIMI_SMOKE and exits 0 (pass) or 1 (fail). It can't judge how she looks or feels: that's for people.
 */
async function smokeTest() {
  const report = { platform: process.platform, version: app.getVersion(), checks: {}, errors: [] };
  const check = (name, ok, info) => { report.checks[name] = { ok, ...(info !== undefined ? { info } : {}) }; };
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const finish = (code) => {
    report.pass = code === 0;
    try { writeFileSync(SMOKE, JSON.stringify(report, null, 2)); } catch { /* the exit code still tells */ }
    app.exit(code);
  };
  setTimeout(() => { report.errors.push('timed out after 120 s'); finish(1); }, 120_000);
  win.webContents.on('render-process-gone', (_e, d) => { report.errors.push(`her page crashed: ${d.reason}`); finish(1); });
  win.webContents.on('console-message', (e) => { if (e.level === 'error') report.errors.push(String(e.message).slice(0, 300)); });
  try {
    // 1. Her page and body: wait for both .mimi-body and the Three.js <canvas> (mounted after paint in useEffect).
    let page = null;
    for (let i = 0; i < 60 && !(page?.body && page?.canvas); i++) {
      await wait(1000);
      page = await win.webContents.executeJavaScript(`(() => {
        const c = document.querySelector('canvas');
        return { canvas: !!c, body: !!document.querySelector('.mimi-body'), webgl: !!(c && (c.getContext('webgl2') || c.getContext('webgl'))) };
      })()`).catch(() => null);
    }
    check('page', !!page?.canvas && !!page?.body, page);
    // 2. Settings and memory files in her data folder.
    setSetting('size', settings.size);
    check('settings file', existsSync(settingsFile()));
    writeFileSync(memoryFile(), JSON.stringify({ version: 1, facts: [], notes: [], todos: [], reminders: [], quests: [] }));
    check('memory file', looksLikeMemory(JSON.parse(readFileSync(memoryFile(), 'utf8'))));
    // 3. The app watcher (macOS lsappinfo, Windows PowerShell): still running after a few seconds.
    watchApps();
    await wait(6000);
    check('app watcher', !!appWatch && !appWatch.stopped, currentApp ?? 'no app reported (fine on a CI machine)');
    if (appWatch) appWatch.stop();
    // 4. Her hands that are safe on a CI machine: volume up, then back down.
    for (const type of ['volume_up', 'volume_down']) {
      const r = await act({ type }).catch((e) => ({ ok: false, error: String(e) }));
      // A Mac CI machine may have no sound device to change; volume actions are required on Windows.
      check(`act ${type}`, r.ok || process.platform !== 'win32', r);
    }
    if (process.platform === 'win32') {
      const r = await act({ type: 'optimize_check' }).catch((e) => ({ ok: false, error: String(e) }));
      const info = r.info && typeof r.info === 'object' ? r.info : {};
      check('computer optimization check', r.ok && Number.isFinite(info.diskFree) && Number.isFinite(info.memoryFreePct)
        && Number.isFinite(info.cpuBusy) && Array.isArray(info.startupApps) && Number.isFinite(info.startupTotal), {
        disk: Number.isFinite(info.diskFree), memory: Number.isFinite(info.memoryFreePct),
        cpu: Number.isFinite(info.cpuBusy), startupApps: Array.isArray(info.startupApps),
      });
    }
  } catch (e) {
    report.errors.push(`smoke test threw: ${e?.stack ?? e}`);
  }
  const failed = Object.entries(report.checks).filter(([, c]) => !c.ok).map(([n]) => n);
  if (failed.length) report.errors.push(`failed: ${failed.join(', ')}`);
  finish(failed.length || report.errors.some((m) => /smoke test threw|crashed/.test(m)) ? 1 : 0);
}

app.on('second-instance', callOver);
app.on('will-quit', () => { globalShortcut.unregisterAll(); appWatch?.stop(); });
app.on('window-all-closed', () => app.quit());
