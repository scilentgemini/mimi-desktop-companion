// Her controls for the computer itself, and quick answers about it: lock, screen off, sleep, dark/light mode, empty
// the trash, quit an app, hide everything; free space, online, memory, CPU, OS/version, uptime and music details.
// A fixed list (main's act() only calls these by name); no user text becomes a command.
//
// Sleep and emptying the trash are asked first by the page every time (src/brain/actions.ts askEveryTime).
// Each one: macOS first (it's tested there), then Windows.
import { net, nativeTheme, shell } from 'electron';
import { execFile } from 'node:child_process';
import { promises as dns } from 'node:dns';
import { statfs } from 'node:fs/promises';
import { cpus, freemem, homedir, platform, release, totalmem, type as osType, uptime as systemUptime } from 'node:os';

const mac = process.platform === 'darwin', win32 = process.platform === 'win32';
const run = (file, args, ms = 8000) => new Promise((res) => execFile(file, args, { timeout: ms, windowsHide: true, maxBuffer: 8 * 1024 * 1024 },
  (err, out, errOut) => res(err ? { error: err, out: String(out ?? '').trim(), err: String(errOut ?? '').trim() } : { out: String(out).trim(), err: String(errOut ?? '').trim() })));
const osa = (script, lang) => run('/usr/bin/osascript', [...(lang ? ['-l', lang] : []), '-e', script]);
const ps = (script, ms) => run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], ms);
const nope = (what) => ({ ok: false, error: `i can't ${what} on this system yet` });
const failed = (r, why = "that didn't work") => (r.error ? { ok: false, error: why } : null);
const windowField = String.fromCharCode(31), windowRow = String.fromCharCode(30);

const MAC_WINDOWS = `
on cleanField(value, rowSep, fieldSep)
  set oldDelimiters to AppleScript's text item delimiters
  set AppleScript's text item delimiters to {rowSep, fieldSep, return, linefeed}
  set parts to text items of value
  set AppleScript's text item delimiters to " "
  set value to parts as text
  set AppleScript's text item delimiters to oldDelimiters
  return value
end cleanField
set rowSep to ASCII character 30
set fieldSep to ASCII character 31
set outputRows to ""
tell application "System Events"
  repeat with p in (application processes whose background only is false and visible is true)
    set appName to my cleanField(name of p as text, rowSep, fieldSep)
    set appId to appName
    try
      set appId to my cleanField(bundle identifier of p as text, rowSep, fieldSep)
    end try
    set pid to unix id of p as text
    repeat with i from 1 to count of windows of p
      set windowTitle to name of window i of p as text
      if windowTitle is not "" then
        set windowTitle to my cleanField(windowTitle, rowSep, fieldSep)
        set outputRows to outputRows & pid & fieldSep & i & fieldSep & appId & fieldSep & appName & fieldSep & windowTitle & rowSep
      end if
    end repeat
  end repeat
end tell
return outputRows
`;

const WINDOWS_API = String.raw`Add-Type -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Text;
public static class MimiWindows {
  public delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumWindowsProc callback, IntPtr lParam);
  [DllImport("user32.dll")] public static extern bool EnumChildWindows(IntPtr hWndParent, EnumWindowsProc callback, IntPtr lParam);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool IsWindow(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr hWnd);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetWindowText(IntPtr hWnd, StringBuilder text, int max);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetWindowTextLength(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern int GetWindowLong(IntPtr hWnd, int index);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint processId);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern bool AttachThreadInput(uint idAttach, uint idAttachTo, bool fAttach);
  [DllImport("user32.dll")] public static extern bool BringWindowToTop(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int command);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern void keybd_event(byte bVk, byte bScan, uint dwFlags, UIntPtr dwExtraInfo);
  [DllImport("kernel32.dll")] public static extern uint GetCurrentThreadId();
  [DllImport("dwmapi.dll")] public static extern int DwmGetWindowAttribute(IntPtr hWnd, int dwAttribute, out int pvAttribute, int cbAttribute);

  // Store/UWP apps are hosted inside ApplicationFrameHost.exe; their real process owns a child window.
  private static uint RealPid(IntPtr hWnd, uint pid, string procName) {
    if (!procName.Equals("ApplicationFrameHost", StringComparison.OrdinalIgnoreCase)) return pid;
    uint childPid = pid;
    EnumChildWindows(hWnd, delegate(IntPtr child, IntPtr lp) {
      uint p;
      GetWindowThreadProcessId(child, out p);
      if (p != 0 && p != pid) { childPid = p; return false; }
      return true;
    }, IntPtr.Zero);
    return childPid;
  }

  public static string List() {
    var rows = new List<string>();
    var listed = EnumWindows(delegate(IntPtr hWnd, IntPtr lParam) {
      if (!IsWindowVisible(hWnd)) return true;
      // Skip tool windows (floating overlays, invisible helpers) and DWM-cloaked UWP/virtual-desktop ghosts.
      if ((GetWindowLong(hWnd, -20) & 0x00000080) != 0) return true;
      int cloaked = 0;
      if (DwmGetWindowAttribute(hWnd, 14, out cloaked, Marshal.SizeOf(typeof(int))) == 0 && cloaked != 0) return true;
      var length = GetWindowTextLength(hWnd);
      if (length < 1) return true;
      var title = new StringBuilder(length + 1);
      GetWindowText(hWnd, title, title.Capacity);
      var titleText = title.ToString();
      if (titleText == "Program Manager" || titleText == "Windows Input Experience") return true;
      uint pid;
      GetWindowThreadProcessId(hWnd, out pid);
      var appId = "process-" + pid;
      var appName = "App";
      try {
        using (var process = Process.GetProcessById((int)pid)) {
          var realPid = RealPid(hWnd, pid, process.ProcessName);
          using (var target = realPid == pid ? process : Process.GetProcessById((int)realPid)) {
            appId = target.ProcessName.ToLowerInvariant();
            if (appId == "textinputhost" || appId == "applicationframehost") return true;
            appName = appId;
            try {
              var description = target.MainModule.FileVersionInfo.FileDescription;
              if (!String.IsNullOrWhiteSpace(description)) appName = description;
            } catch (System.ComponentModel.Win32Exception) {}
          }
        }
      } catch (ArgumentException) {}
      var sep = ((char)31).ToString();
      var cleanTitle = titleText.Replace("\r", " ").Replace("\n", " ").Replace(sep, " ");
      var row = hWnd.ToInt64() + sep + appId + sep + appName.Replace(sep, " ") + sep + cleanTitle;
      rows.Add(Convert.ToBase64String(Encoding.UTF8.GetBytes(row)));
      return true;
    }, IntPtr.Zero);
    if (!listed) throw new InvalidOperationException("Could not enumerate app windows.");
    return String.Join(Environment.NewLine, rows.ToArray());
  }

  public static bool Focus(long handle) {
    var hWnd = new IntPtr(handle);
    if (!IsWindow(hWnd)) return false;
    // Only restore if minimized so maximized windows stay maximized.
    if (IsIconic(hWnd)) ShowWindow(hWnd, 9);
    // Windows blocks SetForegroundWindow from background processes; attaching to the foreground thread (plus a
    // harmless Alt tap fallback) lets the user-requested window come cleanly to the front.
    var fg = GetForegroundWindow();
    uint fgPid;
    var fgThread = fg != IntPtr.Zero ? GetWindowThreadProcessId(fg, out fgPid) : 0;
    var curThread = GetCurrentThreadId();
    var attached = fgThread != 0 && fgThread != curThread && AttachThreadInput(curThread, fgThread, true);
    try {
      BringWindowToTop(hWnd);
      if (SetForegroundWindow(hWnd)) return true;
      // Fallback: a synthetic Alt key press satisfies Windows' foreground lock without changing input state.
      keybd_event(0x12, 0, 0, UIntPtr.Zero);
      keybd_event(0x12, 0, 2, UIntPtr.Zero);
      BringWindowToTop(hWnd);
      return SetForegroundWindow(hWnd);
    } finally {
      if (attached) AttachThreadInput(curThread, fgThread, false);
    }
  }
}
'@
`;

async function appWindows() {
  if (mac) {
    const r = await osa(MAC_WINDOWS);
    if (r.error) return { ok: false, error: "macOS didn't allow access to app windows. Allow Mimi under System Settings → Privacy & Security → Accessibility, then try again." };
    try {
      const windows = r.out.split(windowRow).filter(Boolean).map((row) => {
      const [pid, index, appId, appName, ...title] = row.split(windowField);
        if (!/^\d+$/.test(pid) || !/^\d+$/.test(index) || !appId || !appName || !title.length) throw new Error('invalid window row');
        return { handle: Number(pid), index: Number(index), appId, appName, title: title.join(windowField) };
      });
      return { ok: true, windows };
    } catch {
      return { ok: false, error: "i couldn't read the app window list from macOS." };
    }
  }
  if (win32) {
    const r = await ps(`${WINDOWS_API}\n[MimiWindows]::List()`, 12000);
    if (r.error) return { ok: false, error: "i couldn't list app windows on Windows." };
    try {
      const windows = r.out.split(/\r?\n/).filter(Boolean).map((line) => {
        const [handle, appId, appName, ...title] = Buffer.from(line, 'base64').toString('utf8').split(windowField);
        if (!/^\d+$/.test(handle) || !appId || !appName || !title.length) throw new Error('invalid window row');
        return { handle: Number(handle), appId, appName, title: title.join(windowField) };
      });
      return { ok: true, windows };
    } catch {
      return { ok: false, error: "i couldn't read the app window list from Windows." };
    }
  }
  return { ok: false, error: "i can't find app windows on this system yet." };
}

/** Window titles are queried only after the user asks to switch apps or start a work session. */
export async function listAppWindows() {
  const result = await appWindows();
  if (!result.ok) return result;
  return {
    ok: true,
    windows: result.windows.filter((w) => !/^(electron|mimi)$/i.test(w.appName) && w.title.trim()).slice(0, 40),
  };
}

/** Recheck the selected app/title before focusing; never trust a stale window handle from the page. */
export async function focusAppWindow(target) {
  if (!target || typeof target.appId !== 'string' || typeof target.title !== 'string') {
    return { ok: false, error: 'that window is no longer available; choose it again.' };
  }
  const result = await appWindows();
  if (!result.ok) return result;
  const matches = result.windows.filter((w) => w.appId === target.appId && w.title === target.title);
  const window = typeof target.handle === 'number'
    ? matches.find((w) => w.handle === target.handle && (target.index === undefined || w.index === target.index))
    : matches.length === 1 ? matches[0] : undefined;
  if (!window) return { ok: false, error: 'i can no longer identify that window uniquely; choose it again.' };
  if (mac) {
    const r = await osa(`tell application "System Events"
try
  set targetProcess to first application process whose unix id is ${window.handle}
  set targetWindowTitle to name of window ${window.index} of targetProcess
on error errMsg number errNum
  return "activation-error|" & errNum & "|" & errMsg
end try
try
  perform action "AXRaise" of window ${window.index} of targetProcess
  set frontmost of targetProcess to true
  delay 0.1
  if frontmost of targetProcess and name of window 1 of targetProcess is targetWindowTitle then return "window"
  return "window-error|not-confirmed|The requested window did not become the app's front window"
on error errMsg number errNum
  return "window-error|" & errNum & "|" & errMsg
end try
end tell`);
    const failure = r.out.match(/^(activation|window)-error\|([^|]+)\|([\s\S]*)$/);
    if (failure) {
      const code = /^-?\d+$/.test(failure[2]) ? ` (AppleScript error ${failure[2]})` : '';
      const detail = `${failure[3].replace(/\s+/g, ' ').slice(0, 240)}${code}`;
      if (failure[1] === 'activation') return { ok: false, error: `macOS couldn't activate this app: ${detail}` };
      return failure[2] === 'not-confirmed'
        ? { ok: true, windowSelected: false, error: detail }
        : { ok: false, error: `macOS couldn't raise the selected window: ${detail}` };
    }
    if (r.error) {
      const detail = r.err.replace(/\s+/g, ' ').slice(0, 240) || r.error.code || 'unknown AppleScript error';
      return { ok: false, error: `macOS couldn't activate this app: ${detail}` };
    }
    return { ok: true, windowSelected: r.out === 'window' };
  }
  if (win32) {
    const r = await ps(`${WINDOWS_API}\n[MimiWindows]::Focus([long]${window.handle})`, 8000);
    return r.error || r.out.toLowerCase() !== 'true'
      ? { ok: false, error: "Windows couldn't bring that window forward." }
      : { ok: true, windowSelected: true };
  }
  return { ok: false, error: "i can't switch app windows on this system yet." };
}

// --- Controls ----------------------------------------------------------------------------------------------------

/**
 * Lock: on a Mac there's no command that locks, but turning the screen off does once the Mac asks for the password
 * right away (Lock Screen settings). So she checks that first and says when it isn't so.
 */
async function lock() {
  if (mac) {
    const s = await run('/usr/sbin/sysadminctl', ['-screenLock', 'status']);
    const said = `${s.out} ${s.err}`; // it reports on stderr
    const delay = said.match(/delay is (\d+) seconds/)?.[1];
    const off = /screenLock is off/i.test(said);
    const r = await run('/usr/bin/pmset', ['displaysleepnow']);
    if (r.error) return { ok: false, error: "that didn't work" };
    if (off) return { ok: true, info: { note: 'nopassword' } };
    if (delay) return { ok: true, info: { note: 'delay', seconds: Number(delay) } };
    return { ok: true };
  }
  if (win32) return failed(await run('rundll32.exe', ['user32.dll,LockWorkStation'])) ?? { ok: true };
  return nope('lock the screen');
}

async function screenOff() {
  if (mac) return failed(await run('/usr/bin/pmset', ['displaysleepnow'])) ?? { ok: true };
  // SC_MONITORPOWER 2 = off. Wait briefly so releasing Enter doesn't wake it, and PostMessage so hung apps can't block it.
  if (win32) return failed(await ps(`Start-Sleep -Milliseconds 400; $s = Add-Type -MemberDefinition '[DllImport("user32.dll")] public static extern bool PostMessage(IntPtr h, uint m, IntPtr w, IntPtr l);' -Name S -Namespace W -PassThru; [void]$s::PostMessage([IntPtr]0xFFFF, 0x0112, [IntPtr]0xF170, [IntPtr]2)`)) ?? { ok: true };
  return nope('turn the screen off');
}

async function sleepNow() {
  if (mac) return failed(await run('/usr/bin/pmset', ['sleepnow'])) ?? { ok: true };
  // Suspend (not hibernate), the same as Start → Power → Sleep.
  if (win32) return failed(await ps("Add-Type -AssemblyName System.Windows.Forms; [System.Windows.Forms.Application]::SetSuspendState('Suspend', $false, $false) | Out-Null")) ?? { ok: true };
  return nope('put the computer to sleep');
}

/** dark: true / false, or null to switch to the other one. */
async function theme(dark) {
  const want = dark ?? !nativeTheme.shouldUseDarkColors;
  if (mac) {
    const r = await osa(`tell application "System Events" to tell appearance preferences to set dark mode to ${want}`);
    return r.error ? { ok: false, error: 'macOS didn\'t let me (System Settings → Privacy & Security → Automation → Mimi → System Events)' } : { ok: true, info: { dark: want } };
  }
  if (win32) {
    const v = want ? 0 : 1; // the registry stores "uses light theme"
    const key = 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Themes\\Personalize';
    // Broadcast WM_SETTINGCHANGE ("ImmersiveColorSet") after flipping the registry so Explorer and open apps refresh at once.
    const r = await ps(`Set-ItemProperty -Path '${key}' -Name AppsUseLightTheme -Value ${v} -Type Dword; Set-ItemProperty -Path '${key}' -Name SystemUsesLightTheme -Value ${v} -Type Dword; $t = Add-Type -MemberDefinition '[DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern IntPtr SendMessageTimeout(IntPtr h, uint m, UIntPtr w, string l, uint f, uint to, out UIntPtr r);' -Name Theme -Namespace W -PassThru; $out = [UIntPtr]::Zero; [void]$t::SendMessageTimeout([IntPtr]0xFFFF, 0x001A, [UIntPtr]::Zero, 'ImmersiveColorSet', 2, 1000, [ref]$out)`);
    return failed(r) ?? { ok: true, info: { dark: want } };
  }
  return nope('change the theme');
}

/** How many things are in the trash (asked before emptying it). null = couldn't tell. */
async function trashCount() {
  if (mac) {
    // Through Finder: the Trash folder itself is off limits to apps without Full Disk Access.
    const r = await osa('tell application "Finder" to count items of trash');
    if (r.error) return { ok: false, error: 'macOS didn\'t let me look (System Settings → Privacy & Security → Automation → Mimi → Finder)' };
    return { ok: true, info: { count: Number(r.out) || 0 } };
  }
  if (win32) {
    const r = await ps('(New-Object -ComObject Shell.Application).NameSpace(10).Items().Count');
    return r.error ? { ok: false, error: "i couldn't look in the recycle bin" } : { ok: true, info: { count: Number(r.out) || 0 } };
  }
  return nope('look in the trash');
}

async function emptyTrash() {
  if (mac) {
    const r = await osa('tell application "Finder" to empty trash');
    return r.error ? { ok: false, error: "Finder didn't empty it" } : { ok: true };
  }
  if (win32) return failed(await ps('Clear-RecycleBin -Force -ErrorAction Stop', 60_000), "the recycle bin didn't empty") ?? { ok: true };
  return nope('empty the trash');
}

/**
 * Quit a running app the normal way (it can still ask you to save). Only apps that are open: a name that doesn't
 * match one is just "not open". Never a force quit.
 */
async function quitApp(name, me) {
  const want = name.toLowerCase().replace(/\.app$|\.exe$/, '');
  if (mac) {
    // AppKit's own "quit" (what the Dock does), no Automation permission needed. The name travels as JSON data.
    const script = `ObjC.import("AppKit"); var want = ${JSON.stringify(want)}, me = ${JSON.stringify(me.toLowerCase())};`
      + 'var hit = $.NSWorkspace.sharedWorkspace.runningApplications.js.filter(function (a) { var n = a.localizedName.js.toLowerCase();'
      + ' return a.activationPolicy == 0 && n !== me && n !== "finder" && (n === want || n.replace(/\\s+/g, "") === want.replace(/\\s+/g, "")); });'
      + 'hit.forEach(function (a) { a.terminate; }); hit.length ? hit[0].localizedName.js : ""';
    const r = await osa(script, 'JavaScript');
    if (r.error) return { ok: false, error: "that didn't work" };
    return r.out ? { ok: true, info: { app: r.out } } : { ok: false, error: `${name} isn't open`, info: { notOpen: true } };
  }
  if (win32) {
    // CloseMainWindow = clicking its X: the app can still ask to save. Never close Mimi, Electron, or explorer.
    const r = await ps(`$w = ${psString(want)}; $wn = $w -replace '\\s+',''; $skip = @(${psString(me.toLowerCase())}, 'electron', 'explorer'); `
      + `$p = @(Get-Process -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 -and ($skip -notcontains $_.ProcessName.ToLowerInvariant()) -and (`
      + `$_.ProcessName.ToLowerInvariant() -eq $w -or ($_.ProcessName.ToLowerInvariant() -replace '\\s+','') -eq $wn `
      + `-or ($_.Description -and ($_.Description.ToLowerInvariant() -eq $w -or ($_.Description.ToLowerInvariant() -replace '\\s+','') -eq $wn)) `
      + `-or $_.MainWindowTitle -like "*$w*") }); `
      + `if ($p.Count -gt 0) { $p | ForEach-Object { [void]$_.CloseMainWindow() }; $first = $p[0]; if ($first.Description) { $first.Description } else { $first.ProcessName } } else { "" }`);
    if (r.error) return { ok: false, error: "that didn't work" };
    return r.out ? { ok: true, info: { app: r.out } } : { ok: false, error: `${name} isn't open`, info: { notOpen: true } };
  }
  return nope('quit apps');
}
const psString = (s) => `'${s.replace(/'/g, "''")}'`; // a PowerShell string literal: nothing inside it runs

/** Hide every app so you see the desktop (she stays). `keep` = her own app's names. */
async function showDesktop(keep, restore) {
  if (mac) {
    const names = keep.map((n) => JSON.stringify(n)).join(', ');
    const r = await osa(`tell application "System Events" to set visible of (every process whose visible is true and background only is false and name is not in {${names}, "Finder"}) to false`);
    return r.error ? { ok: false, error: 'macOS didn\'t let me (System Settings → Privacy & Security → Automation → Mimi → System Events)' } : { ok: true };
  }
  if (win32) {
    const r = await ps('(New-Object -ComObject Shell.Application).MinimizeAll()');
    setTimeout(restore, 400); // that minimises her too: she comes straight back
    return failed(r) ?? { ok: true };
  }
  return nope('hide your windows');
}

async function openStorage() {
  const url = mac ? 'x-apple.systempreferences:com.apple.settings.Storage' : win32 ? 'ms-settings:storagesense' : null;
  if (!url) return nope('show what takes up space');
  await shell.openExternal(url);
  return { ok: true };
}

// --- Quick answers -----------------------------------------------------------------------------------------------

async function diskSpace() {
  const s = await statfs(homedir());
  return { ok: true, info: { free: s.bavail * s.bsize, total: s.blocks * s.bsize } };
}

/** Online = the network is up and a name can be looked up. Plus how you're connected. */
async function online() {
  const up = net.isOnline();
  const reach = up && await Promise.race([dns.lookup('www.apple.com').then(() => true, () => false), new Promise((r) => setTimeout(() => r(false), 3000))]);
  let via = '';
  if (mac) {
    const dev = (await run('/sbin/route', ['-n', 'get', 'default'])).out?.match(/interface:\s*(\S+)/)?.[1];
    if (dev) {
      const ports = (await run('/usr/sbin/networksetup', ['-listallhardwareports'])).out ?? '';
      const port = ports.split(/\n\s*\n/).find((b) => new RegExp(`Device: ${dev}\\b`).test(b))?.match(/Hardware Port: (.+)/)?.[1] ?? '';
      via = /wi-?fi|airport/i.test(port) ? 'wifi' : /ethernet|thunderbolt|lan|usb/i.test(port) ? 'cable' : /iphone|bluetooth/i.test(port) ? 'phone' : dev.startsWith('utun') ? 'vpn' : '';
    }
  } else if (win32) {
    // Sort by combined RouteMetric + InterfaceMetric (Windows' real default-route preference).
    const r = await ps('$rt = Get-NetRoute -DestinationPrefix 0.0.0.0/0 -ErrorAction SilentlyContinue | Sort-Object { $_.RouteMetric + $_.InterfaceMetric } | Select-Object -First 1; if ($rt) { $ad = Get-NetAdapter -InterfaceIndex $rt.InterfaceIndex -ErrorAction SilentlyContinue; "$($ad.PhysicalMediaType)|$($ad.InterfaceDescription)" }');
    via = /802\.11|wireless|wi-?fi/i.test(r.out ?? '') ? 'wifi' : /802\.3|ethernet/i.test(r.out ?? '') ? 'cable' : /vpn|wireguard|tailscale|tunnel|wintun/i.test(r.out ?? '') ? 'vpn' : '';
  }
  return { ok: true, info: { online: !!reach, network: up, via } };
}

/** Top apps by a column of `ps`, helpers added to their app ("Google Chrome Helper (Renderer)" → Google Chrome). */
async function topApps(by, me) {
  const label = by === 'mem' ? 'memory' : 'CPU';
  if (mac) {
    const r = await run('/bin/ps', ['-Aco', `${by === 'cpu' ? '%cpu' : 'rss'}=,comm=`]);
    if (r.error) throw new Error(`couldn't check which apps use the most ${label}`);
    const sum = new Map();
    for (const line of (r.out ?? '').split('\n')) {
      const m = line.trim().match(/^([\d.]+)\s+(.+)$/);
      if (!m) continue;
      const name = m[2].replace(/\s+(Helper|Web Content|Networking|GPU Process|Renderer).*$/i, '').trim();
      if (!name || name.toLowerCase() === me.toLowerCase() || /^(kernel_task|WindowServer|launchd|mds.*|ps)$/.test(name)) continue;
      sum.set(name, (sum.get(name) ?? 0) + Number(m[1]));
    }
    return [...sum]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 3)
      .map(([name, value]) => ({ name, value: by === 'cpu' ? value / cpus().length : value * 1024 })); // ps %cpu is per core
  }
  if (win32) {
    // Exclude Mimi, Electron (dev), and Windows core/shell services so answers name real apps (like macOS does).
    const winSkip = [
      me.toLowerCase(), 'electron', 'idle', 'system', 'registry', 'memory compression', 'svchost', 'dwm',
      'csrss', 'lsass', 'smss', 'services', 'wininit', 'winlogon', 'fontdrvhost', 'conhost', 'powershell',
      'wmiprvse', 'searchindexer', 'msmpeng', 'runtimebroker', 'dllhost', 'sihost', 'ctfmon', 'taskhostw',
      'spoolsv', 'audiodg', 'textinputhost', 'startmenuexperiencehost', 'shellexperiencehost', 'searchhost',
      'widgetservice', 'widgets', 'securityhealthservice', 'applicationframehost', '_total',
    ];
    const skipList = `@(${winSkip.map(psString).join(',')})`;
    // Build a friendly name map from running processes (e.g. "brave" → "Brave Browser", "msedge" → "Microsoft Edge").
    const labelHelper = `$labels = @{}; Get-Process -ErrorAction SilentlyContinue | ForEach-Object { $k = $_.ProcessName.ToLowerInvariant(); if (-not $labels.ContainsKey($k)) { $d = ''; try { $d = $_.MainModule.FileVersionInfo.FileDescription } catch {}; $labels[$k] = if ($d -and $d.Trim()) { $d.Trim() } else { $_.ProcessName } } }`;
    const script = by === 'mem'
      ? `[Console]::OutputEncoding=[Text.Encoding]::UTF8; $skip = ${skipList}; ${labelHelper}; `
        + `$rows = @(Get-Process -ErrorAction SilentlyContinue | Where-Object { $skip -notcontains $_.ProcessName.ToLowerInvariant() } `
        + `| Group-Object { $labels[$_.ProcessName.ToLowerInvariant()] } `
        + `| ForEach-Object { [pscustomobject]@{ name = $_.Name; value = [double](($_.Group | Measure-Object WorkingSet64 -Sum).Sum) } } `
        + `| Sort-Object value -Descending | Select-Object -First 3); ConvertTo-Json -InputObject $rows -Compress`
      // PerfFormattedData is Task Manager's real per-process CPU counter (no 500 ms sleep; strips "#N" helper suffixes).
      : `[Console]::OutputEncoding=[Text.Encoding]::UTF8; $skip = ${skipList}; ${labelHelper}; $cores = [Math]::Max(1, [Environment]::ProcessorCount); $totals = @{}; `
        + `Get-CimInstance Win32_PerfFormattedData_PerfProc_Process -ErrorAction SilentlyContinue | ForEach-Object { `
        + `$base = ($_.Name -replace '#\\d+$', '').ToLowerInvariant(); `
        + `if ($skip -notcontains $base -and $_.PercentProcessorTime -gt 0) { `
        + `$label = if ($labels.ContainsKey($base)) { $labels[$base] } else { $_.Name -replace '#\\d+$', '' }; `
        + `$totals[$label] = [double]($totals[$label]) + ([double]$_.PercentProcessorTime / $cores) } }; `
        + `$rows = @($totals.GetEnumerator() | Sort-Object Value -Descending | Select-Object -First 3 | ForEach-Object { [pscustomobject]@{ name = $_.Key; value = [double]$_.Value } }); `
        + `ConvertTo-Json -InputObject $rows -Compress`;
    const r = await ps(script, 8000);
    if (r.error) throw new Error(`couldn't check which apps use the most ${label}`);
    const parsed = JSON.parse(r.out || '[]');
    return Array.isArray(parsed) ? parsed : [parsed];
  }
  return [];
}

async function memory(me) {
  let freePct = Math.round((freemem() / totalmem()) * 100);
  if (mac) {
    // "free memory" on a Mac counts caches the system can drop at once; memory_pressure knows the real figure.
    const pct = (await run('/usr/bin/memory_pressure', ['-Q'])).out?.match(/free percentage:\s*(\d+)%/)?.[1];
    if (pct) freePct = Number(pct);
  }
  return { ok: true, info: { freePct, total: totalmem(), top: await topApps('mem', me) } };
}

/** How busy the processor is over half a second, and who's keeping it busy. */
async function cpu(me) {
  const take = () => cpus().reduce((a, c) => { const t = Object.values(c.times).reduce((x, y) => x + y, 0); return { idle: a.idle + c.times.idle, all: a.all + t }; }, { idle: 0, all: 0 });
  const a = take();
  await new Promise((r) => setTimeout(r, 500));
  const b = take();
  const busy = Math.round(100 * (1 - (b.idle - a.idle) / Math.max(1, b.all - a.all)));
  return { ok: true, info: { busy, top: await topApps('cpu', me) } };
}

const YOUTUBE_BROWSERS = [
  { app: 'Safari', process: 'Safari', label: 'Safari', safari: true },
  { app: 'Google Chrome', process: 'Google Chrome', label: 'Chrome' },
  { app: 'Brave Browser', process: 'Brave Browser', label: 'Brave' },
  { app: 'Microsoft Edge', process: 'Microsoft Edge', label: 'Edge' },
  { app: 'Chromium', process: 'Chromium', label: 'Chromium' },
];
const YOUTUBE_PLAYBACK_JS = `(() => {
  if (location.hostname !== 'youtube.com' && !location.hostname.endsWith('.youtube.com')) return 'none';
  const video = Array.from(document.querySelectorAll('video')).find(v => !v.paused && !v.ended && v.readyState >= 2);
  if (!video) return 'paused';
  const title = document.querySelector('h1.ytd-watch-metadata yt-formatted-string')?.textContent?.trim()
    || document.querySelector('h1.ytd-watch-metadata')?.textContent?.trim()
    || document.title.replace(/\\s+-\\s+YouTube\\s*$/i, '').trim();
  return JSON.stringify({ title: title || null });
})()`;

function youtubeCheckScript(browser) {
  const readState = browser.safari
    ? `do JavaScript ${JSON.stringify(YOUTUBE_PLAYBACK_JS)} in browserTab`
    : `execute browserTab javascript ${JSON.stringify(YOUTUBE_PLAYBACK_JS)}`;
  return `set playbackResult to "none"
set activeResult to false
tell application "${browser.app}"
  repeat with browserWindow in windows
    repeat with browserTab in tabs of browserWindow
      if activeResult is false then
        set tabUrl to URL of browserTab
        if tabUrl contains "youtube.com" then
          set tabState to ${readState}
          if tabState is "paused" then set playbackResult to "youtube"
          if tabState is not "paused" and tabState is not "none" then
            set playbackResult to tabState
            set activeResult to true
          end if
        end if
      end if
    end repeat
  end repeat
end tell
return playbackResult`;
}

async function youtubeStatus() {
  let foundYoutube = false;
  let blockedBrowser = null;
  for (const browser of YOUTUBE_BROWSERS) {
    if ((await run('/usr/bin/pgrep', ['-x', browser.process])).error) continue;
    const r = await osa(youtubeCheckScript(browser));
    if (r.error) {
      blockedBrowser ??= browser;
      continue;
    }
    if (r.out !== 'none' && r.out !== 'youtube') {
      let title = '';
      try {
        const result = JSON.parse(r.out);
        title = typeof result?.title === 'string' ? result.title.trim() : '';
      } catch {
        return { ok: false, error: `i couldn't read YouTube's title in ${browser.label}` };
      }
      return { ok: true, info: { playing: true, player: 'YouTube', ...(title ? { title } : { titleUnavailable: true }) } };
    }
    if (r.out === 'youtube') foundYoutube = true;
  }
  if (blockedBrowser) {
    return {
      ok: false,
      error: `i couldn't check YouTube in ${blockedBrowser.label}. Allow Mimi to control ${blockedBrowser.label} in System Settings → Privacy & Security → Automation, and enable “Allow JavaScript from Apple Events” in its Developer settings`,
    };
  }
  return { ok: true, info: { playing: false, player: foundYoutube ? 'YouTube' : null } };
}

/** Windows media status via built-in SMTC: works for Spotify, YouTube in browsers, Apple Music, VLC, etc. */
async function winMusicStatus() {
  const script = String.raw`
[Console]::OutputEncoding = [Text.Encoding]::UTF8
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$asTaskGeneric = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
  $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation` + '`' + String.raw`1'
})[0]
function Await($op, $t) {
  $m = $asTaskGeneric.MakeGenericMethod($t)
  $task = $m.Invoke($null, @($op))
  $task.Wait(3000) | Out-Null
  $task.Result
}
[Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager, Windows.Media.Control, ContentType=WindowsRuntime] | Out-Null
$mgr = Await ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager]::RequestAsync()) ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager])
if (-not $mgr) { '{"none":true}'; exit }
$sessions = @($mgr.GetSessions())
$cur = $mgr.GetCurrentSession()
# Prefer a session that is actively playing right now over a paused one.
$picked = $sessions | Where-Object { $_.GetPlaybackInfo().PlaybackStatus.ToString() -eq 'Playing' } | Select-Object -First 1
if (-not $picked) { $picked = $cur }
if (-not $picked -and $sessions.Count -gt 0) { $picked = $sessions[0] }
if (-not $picked) { '{"none":true}'; exit }
$pb = $picked.GetPlaybackInfo()
$title = ''; $artist = ''
try {
  $props = Await ($picked.TryGetMediaPropertiesAsync()) ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionMediaProperties])
  if ($props) { $title = [string]$props.Title; $artist = [string]$props.Artist }
} catch {}
[pscustomobject]@{
  app = [string]$picked.SourceAppUserModelId
  status = [string]$pb.PlaybackStatus
  title = $title
  artist = $artist
} | ConvertTo-Json -Compress
`;
  const r = await ps(script, 8000);
  if (r.error) return { ok: false, error: "i couldn't check Windows media playback right now" };
  let data;
  try { data = JSON.parse(r.out || '{}'); } catch { return { ok: false, error: "i couldn't read media playback info from Windows" }; }
  if (data.none || !data.app) return { ok: true, info: { playing: false, player: null } };
  const rawApp = String(data.app).toLowerCase();
  const playing = String(data.status).toLowerCase() === 'playing';
  let title = String(data.title ?? '').trim();
  const artist = String(data.artist ?? '').trim();
  // Map Windows SourceAppUserModelId (e.g. "Brave", "Spotify.exe", "AppleInc.AppleMusicWin_...") to a clean label.
  const isBrowser = /brave|chrome|msedge|edge|firefox|opera|vivaldi/.test(rawApp);
  let player = 'your media player';
  if (rawApp.includes('spotify')) player = 'Spotify';
  else if (rawApp.includes('applemusic') || rawApp.includes('itunes')) player = 'Apple Music';
  else if (rawApp.includes('vlc')) player = 'VLC';
  else if (rawApp.includes('brave')) player = 'Brave';
  else if (rawApp.includes('chrome')) player = 'Chrome';
  else if (rawApp.includes('msedge') || rawApp.includes('edge')) player = 'Edge';
  else if (rawApp.includes('firefox')) player = 'Firefox';
  else if (rawApp.includes('opera')) player = 'Opera';
  else if (rawApp.includes('vivaldi')) player = 'Vivaldi';
  else {
    const clean = String(data.app).split(/[\\/!]/).pop().replace(/\.exe$/i, '').trim();
    if (clean) player = clean;
  }
  if (isBrowser && /\s+-\s+YouTube\s*$/i.test(title)) {
    title = title.replace(/\s+-\s+YouTube\s*$/i, '').trim();
    player = 'YouTube';
  }
  if (!playing) return { ok: true, info: { playing: false, player } };
  return {
    ok: true,
    info: { playing: true, player, ...(title ? { title } : { titleUnavailable: true }), ...(artist ? { artist } : {}) },
  };
}

async function musicStatus() {
  if (win32) return winMusicStatus();
  if (!mac) return { ok: false, error: "i can only check media playback on Mac or Windows for now" };
  const open = [];
  for (const player of ['Spotify', 'Music']) {
    if ((await run('/usr/bin/pgrep', ['-x', player])).error) continue;
    const r = await osa(`tell application "${player}" to get player state as text`);
    if (r.error) return { ok: false, error: `i couldn't check ${player}'s playback status` };
    const state = r.out.toLowerCase();
    open.push({ player, playing: state === 'playing' });
    if (state === 'playing') {
      const metadata = await osa(`tell application "${player}" to return name of current track & (character id 30) & artist of current track`);
      if (metadata.error) return { ok: true, info: { playing: true, player, titleUnavailable: true } };
      const [title = '', artist = ''] = metadata.out.split('\x1e').map((part) => part.trim());
      return {
        ok: true,
        info: { playing: true, player, ...(title ? { title } : { titleUnavailable: true }), ...(artist ? { artist } : {}) },
      };
    }
  }
  const youtube = await youtubeStatus();
  if (!youtube.ok || youtube.info.playing || youtube.info.player) return youtube;
  return { ok: true, info: { playing: false, player: open[0]?.player ?? null } };
}

async function osInfo() {
  if (mac) {
    const r = await run('/usr/bin/sw_vers', ['-productVersion']);
    if (r.error || !r.out) return { ok: false, error: "i couldn't check the macOS version" };
    return { ok: true, info: { name: 'macOS', version: r.out } };
  }
  if (win32) {
    const r = await ps(`$os = Get-CimInstance Win32_OperatingSystem; [pscustomobject]@{ name = $os.Caption; build = $os.BuildNumber } | ConvertTo-Json -Compress`);
    if (r.error) return { ok: false, error: "i couldn't check the Windows version" };
    try {
      const { name, build } = JSON.parse(r.out);
      if (!name) throw new Error('missing Windows name');
      return { ok: true, info: { name, build } };
    } catch {
      return { ok: false, error: "i couldn't read the Windows version" };
    }
  }
  const name = platform() === 'linux' ? 'Linux' : osType();
  return { ok: true, info: { name, version: release() } };
}

function uptime() {
  return { ok: true, info: { seconds: systemUptime() } };
}

// --- The list main's act() calls -----------------------------------------------------------------------------

export const SYSTEM_ACTIONS = ['lock_screen', 'screen_off', 'sleep', 'dark_mode', 'light_mode', 'switch_theme', 'empty_trash', 'trash_count',
  'quit_app', 'show_desktop', 'disk_space', 'storage', 'online', 'memory', 'cpu', 'os_info', 'uptime', 'music_reaction', 'now_playing'];

/** `me`: her own app's name (never quit, hidden or counted); `restore`: bring her windows back (Windows). */
export async function system(a, { me, keep, restore }) {
  switch (a.type) {
    case 'lock_screen': return lock();
    case 'screen_off': return screenOff();
    case 'sleep': return sleepNow();
    case 'dark_mode': return theme(true);
    case 'light_mode': return theme(false);
    case 'switch_theme': return theme(null);
    case 'trash_count': return trashCount();
    case 'empty_trash': return emptyTrash();
    case 'quit_app': return quitApp(String(a.target ?? ''), me);
    case 'show_desktop': return showDesktop(keep, restore);
    case 'storage': return openStorage();
    case 'disk_space': return diskSpace();
    case 'online': return online();
    case 'memory': return memory(me);
    case 'cpu': return cpu(me);
    case 'os_info': return osInfo();
    case 'uptime': return uptime();
    case 'music_reaction': case 'now_playing': return musicStatus();
  }
  return { ok: false, error: 'not something i can do' };
}
