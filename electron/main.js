// Mimi's desktop body: the Electron "main process". It owns the OS side only: one transparent window over the
// screen, the tray icon, the hotkey, and senses a web page can't have (cursor anywhere, real idle time, lock/sleep).
// Everything that makes her *her* (mood, ears, chat-brain, how she moves) runs in the page: src/.
//
// Dev:   npm run dev          (Vite dev server + this, with hot reload of the page)
// Built: npm run build && npm start
import { app, BrowserWindow, dialog, globalShortcut, ipcMain, Menu, nativeImage, net, powerMonitor, protocol, screen, shell, Tray } from 'electron';
import { execFile, spawn } from 'node:child_process';
import { existsSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, normalize, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const DEV_URL = process.env.MIMI_DEV_URL; // set by scripts/desktop.mjs
const DIST = join(here, '..', 'dist');
// Summon shortcuts to pick from in the tray. Every shortcut collides with *something* in some app; these collide least.
const HOTKEYS = ['CommandOrControl+Shift+Space', 'Control+Alt+M', 'CommandOrControl+Shift+M', 'Alt+Space'];
const OLLAMA = 'http://127.0.0.1:11434'; // a local model server (https://ollama.com), if you run one
const CURSOR_MS = 33; // ~30 Hz: smooth enough for her eyes, far below what anyone would notice in CPU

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
// Your choices from the tray, kept in the app's own data folder (~/Library/Application Support/mimi/settings.json
// on a Mac, %APPDATA%\mimi\settings.json on Windows), so they survive restarts. Only choice *names* live here;
// what "large" or "zippy" means is in src/companion/settings.ts. To add one: a list here + a value there.
const CHOICES = {
  style: [['3d', '3D'], ['pixel', 'Pixel art']],
  brain: [['local', 'Local model (Ollama)'], ['tiny', 'Her own little brain']],
  size: [['small', 'Small'], ['medium', 'Medium'], ['large', 'Large']],
  speed: [['calm', 'Calm'], ['normal', 'Normal'], ['zippy', 'Zippy']],
  personality: [['steady', 'Predictable'], ['balanced', 'Balanced'], ['impulsive', 'Impulsive']],
  replies: [['careful', 'Careful'], ['normal', 'Normal'], ['playful', 'Playful']],
};
const DEFAULTS = {
  style: '3d',
  brain: 'local', localModel: 'bonsai-2:4b',
  size: 'medium', speed: 'normal', personality: 'balanced', replies: 'normal',
  stayPut: false, showThoughts: false, hotkey: HOTKEYS[0], startAtLogin: false,
  noticeApps: false, // off until you switch it on: she doesn't look at what you're doing unless you want her to
};
let settings = { ...DEFAULTS };
const settingsFile = () => join(app.getPath('userData'), 'settings.json');

function loadSettings() {
  try {
    settings = { ...DEFAULTS, ...JSON.parse(readFileSync(settingsFile(), 'utf8')) };
  } catch {
    // first run (or an unreadable file): defaults
  }
}

function setSetting(key, value) {
  settings[key] = value;
  try {
    writeFileSync(settingsFile(), JSON.stringify(settings, null, 2));
  } catch (e) {
    console.warn('Mimi could not save her settings:', e);
  }
  if (key === 'hotkey') registerHotkey();
  if (key === 'startAtLogin') app.setLoginItemSettings({ openAtLogin: value });
  if (key === 'brain' && value === 'local') warmUp();
  if (key === 'noticeApps') {
    winRestarts = 0; // switching it on again is a fresh start
    if (value) watchApps(); else stopWatchingApps();
  }
  send('settings', settings);
  trayMenu(); // radio marks and the shortcut shown next to "Talk to Mimi"
}

function registerHotkey() {
  globalShortcut.unregisterAll();
  hotkey = null;
  if (settings.hotkey === 'off') return;
  if (globalShortcut.register(settings.hotkey, summon)) hotkey = settings.hotkey;
}

/** 'CommandOrControl+Shift+Space' → '⌘⇧Space' on a Mac, 'Ctrl+Shift+Space' elsewhere. */
function keyLabel(k) {
  if (process.platform !== 'darwin') return k.replace('CommandOrControl', 'Ctrl');
  const sym = { CommandOrControl: '⌘', Control: '⌃', Alt: '⌥', Shift: '⇧' };
  return k.split('+').map((p) => sym[p] ?? p).join('');
}

function createWindow() {
  const area = screen.getPrimaryDisplay().workArea; // the screen minus the menu bar / Dock / taskbar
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
  // The window covers the whole screen, so by default every click must fall through to the apps below.
  // `forward` still sends mouse *moves* to the page, so it can tell when the cursor is over her and grab clicks then.
  win.setIgnoreMouseEvents(true, { forward: true });
  win.loadURL(DEV_URL ?? 'app://mimi/index.html');
  win.once('ready-to-show', () => win.showInactive()); // appear without stealing focus from what you're doing
  win.webContents.on('did-finish-load', () => {
    send('screen', bounds());
    send('settings', settings); // also after a dev reload, so she keeps your choices
    send('quiet', quietUntil);
  });
  win.on('blur', () => send('blur'));
  win.on('closed', () => { win = null; });
}

const send = (channel, data) => win?.webContents.send(`mimi:${channel}`, data);
const bounds = () => win?.getBounds() ?? screen.getPrimaryDisplay().workArea;

// Screen size changed (monitor plugged in, Dock resized): cover the new work area.
function refit() {
  if (!win) return;
  win.setBounds(screen.getPrimaryDisplay().workArea);
  send('screen', bounds());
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
  return ['facts', 'notes', 'todos', 'reminders'].every((k) => d[k] === undefined || Array.isArray(d[k]));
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
    detail: 'Your name, everything you told her, your notes, to-dos and reminders will be deleted from this computer. This can\'t be undone.',
  });
  if (response !== 0) return;
  try {
    rmSync(memoryFile(), { force: true });
  } catch (e) {
    // e.g. the file is locked: nothing was wiped, so the page isn't told to forget (and keeps not saving over it)
    dialog.showMessageBox({ type: 'error', message: "Mimi's memory file couldn't be deleted.", detail: String(e?.message ?? e) });
    return;
  }
  send('memory-wiped');
}
function openMemoryFile() {
  if (!existsSync(memoryFile())) writeFileSync(memoryFile(), JSON.stringify({ version: 1, facts: [], notes: [], todos: [], reminders: [] }, null, 2));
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
/** Load her model into memory ahead of time, so your first message doesn't wait for it (~2–3 s). */
function warmUp() {
  net.fetch(`${OLLAMA}/api/chat`, { method: 'POST', body: JSON.stringify({ model: settings.localModel, messages: [], keep_alive: '30m' }) })
    .catch(() => {}); // no Ollama: she'll fall back to her own brain when you talk to her
}

// --- Which app you're using (opt-in: Tray → "Notice which app I'm using") -----------------------------------------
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
function watchApps() {
  if (appWatch) return;
  if (process.platform === 'darwin') {
    const check = () => execFile('/usr/bin/lsappinfo', ['front'], (e1, asn) => {
      if (e1 || !asn.trim()) return;
      execFile('/usr/bin/lsappinfo', ['info', '-only', 'name', '-only', 'bundleid', asn.trim()], (e2, out) => {
        if (e2) return;
        reportApp(out.match(/^"([^"]+)"/m)?.[1], out.match(/bundleID="([^"]+)"/)?.[1] ?? '');
      });
    });
    const timer = setInterval(check, 2000);
    check();
    appWatch = { stop: () => clearInterval(timer) };
  } else if (process.platform === 'win32') {
    const script = `
      Add-Type @"
      using System; using System.Runtime.InteropServices;
      public class Fg { [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
                        [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint p); }
"@
      $last = ''
      while ($true) {
        $p = 0; [void][Fg]::GetWindowThreadProcessId([Fg]::GetForegroundWindow(), [ref]$p)
        try { $pr = Get-Process -Id $p -ErrorAction Stop; $id = $pr.ProcessName
              try { $n = $pr.MainModule.FileVersionInfo.FileDescription } catch { $n = '' }
              if (-not $n) { $n = $id } } catch { $n = ''; $id = '' }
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
// --- Quiet / hide for an hour (tray) --------------------------------------------------------------------------
// For calls, screen sharing and presenting: things she can't detect on her own (a call in a browser looks like
// browsing). Kept here, not in settings: an hour-long pause shouldn't survive a restart.
const HOUR = 60 * 60_000;
let quietUntil = 0, hiddenUntil = 0, quietTimer = null, hideTimer = null;
const until = (t) => new Date(t).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });

/** Quiet: she stays visible but doesn't start conversations, wander or fly over; reminders still show, in place. */
function setQuiet(on) {
  clearTimeout(quietTimer);
  quietUntil = on ? Date.now() + HOUR : 0;
  if (on) quietTimer = setTimeout(() => setQuiet(false), HOUR);
  send('quiet', quietUntil);
  trayMenu();
}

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
  return { quietUntil, hiddenUntil, visible: !!win?.isVisible(), menu: lastMenu?.items.slice(0, 4).map((i) => i.label) };
});

/** Summon shortcut / "Talk to Mimi": wanting to talk ends a hide. */
function summon() {
  if (hiddenUntil) setHidden(false);
  send('summon');
}
function callOver() {
  if (hiddenUntil) setHidden(false);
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
// On macOS it's a "template" image, so the menu bar tints it for light/dark mode by itself.
function trayIcon() {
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
    px[i] = px[i + 1] = px[i + 2] = 0;
    px[i + 3] = on ? 255 : 0;
  }
  const img = nativeImage.createFromBitmap(px, { width: S, height: S, scaleFactor: 2 });
  if (process.platform === 'darwin') img.setTemplateImage(true);
  return img;
}

function trayMenu() {
  const radio = (key) => CHOICES[key].map(([value, label]) => ({
    label, type: 'radio', checked: settings[key] === value, click: () => setSetting(key, value),
  }));
  const taken = settings.hotkey !== 'off' && !hotkey; // chosen, but another app already owns it
  tray.setContextMenu(lastMenu = Menu.buildFromTemplate([
    { label: 'Talk to Mimi', accelerator: hotkey ?? undefined, registerAccelerator: false, click: summon },
    { label: 'Call her over', click: callOver },
    quietUntil
      ? { label: `Quiet until ${until(quietUntil)} · end now`, click: () => setQuiet(false) }
      : { label: 'Quiet for 1 hour', click: () => setQuiet(true) },
    hiddenUntil
      ? { label: `Hidden until ${until(hiddenUntil)} · show now`, click: () => setHidden(false) }
      : { label: 'Hide for 1 hour', click: () => setHidden(true) },
    { type: 'separator' },
    { label: 'Style', submenu: radio('style') },
    { label: 'Brain', submenu: [...radio('brain'), { type: 'separator' }, { label: `local model: ${settings.localModel}`, enabled: false }] },
    { label: 'Size', submenu: radio('size') },
    { label: 'Speed', submenu: radio('speed') },
    { label: 'Personality', submenu: radio('personality') },
    { label: 'Replies', submenu: radio('replies') },
    {
      label: 'Summon shortcut',
      submenu: [
        ...HOTKEYS.map((k) => ({ label: keyLabel(k), type: 'radio', checked: settings.hotkey === k, click: () => setSetting('hotkey', k) })),
        { label: 'None', type: 'radio', checked: settings.hotkey === 'off', click: () => setSetting('hotkey', 'off') },
        ...(taken ? [{ type: 'separator' }, { label: 'That one is taken by another app', enabled: false }] : []),
      ],
    },
    {
      label: 'Her memory',
      submenu: [
        { label: 'Open her memory file', click: openMemoryFile },
        { label: 'Forget everything…', click: forgetEverything },
      ],
    },
    { label: 'Stay put', type: 'checkbox', checked: settings.stayPut, click: (i) => setSetting('stayPut', i.checked) },
    { label: "Notice which app I'm using", type: 'checkbox', checked: settings.noticeApps, click: (i) => setSetting('noticeApps', i.checked) },
    { label: 'Show her thoughts', type: 'checkbox', checked: settings.showThoughts, click: (i) => setSetting('showThoughts', i.checked) },
    // Only for the installed app: in dev it would register the bare Electron binary to start at login.
    ...(app.isPackaged ? [{ label: 'Start at login', type: 'checkbox', checked: settings.startAtLogin, click: (i) => setSetting('startAtLogin', i.checked) }] : []),
    { type: 'separator' },
    { label: 'Open her lab', click: () => shell.openExternal('https://mimi.mauveine.tech') },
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
  loadSettings();
  createWindow();
  watchCursor();
  watchActivity();
  screen.on('display-metrics-changed', refit);
  screen.on('display-added', refit);
  screen.on('display-removed', refit);

  registerHotkey();
  if (settings.brain === 'local') warmUp();
  if (settings.noticeApps) watchApps();
  tray = new Tray(trayIcon());
  tray.setToolTip('Mimi');
  trayMenu();
});

app.on('second-instance', callOver);
app.on('will-quit', () => { globalShortcut.unregisterAll(); appWatch?.stop(); });
app.on('window-all-closed', () => app.quit());
