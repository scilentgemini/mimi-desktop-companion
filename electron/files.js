// Finding your files, for "find the invoice i made last week". Read-only: she lists matches; you click to open one
// or show it in its folder. She never reads, changes, moves or deletes a file herself.
//
// The page sends a *query* (src/brain/files.ts: words, a kind, a time span), never your sentence, and it's checked
// again here: only plain words, a kind from the list, whole days. The search runs in the system's own index, in
// your home folder only, skipping hidden folders, Library and the insides of apps and libraries:
//   macOS    Spotlight (mdfind): names first, then words inside files (Spotlight already indexes their text)
//   Windows  Windows Search (its SystemIndex, through PowerShell): the same two steps
// Opening is only possible for a file from the latest list, by its number in that list: the page never hands main
// a path. Programs and scripts are shown in their folder instead of opened.
import { execFile } from 'node:child_process';
import { homedir } from 'node:os';
import { basename, dirname, extname, join, relative, sep } from 'node:path';

export const KINDS = ['any', 'pdf', 'image', 'document', 'spreadsheet', 'slides', 'video', 'audio', 'folder'];
const SHOW = 5; // how many she lists
const EXT = {
  pdf: ['pdf'],
  image: ['png', 'jpg', 'jpeg', 'heic', 'gif', 'webp', 'tif', 'tiff', 'bmp', 'svg', 'psd', 'ai', 'raw', 'dng'],
  document: ['doc', 'docx', 'pages', 'rtf', 'txt', 'md', 'odt'],
  spreadsheet: ['xls', 'xlsx', 'csv', 'numbers', 'ods'],
  slides: ['ppt', 'pptx', 'key', 'odp'],
  video: ['mp4', 'mov', 'm4v', 'avi', 'mkv', 'webm'],
  audio: ['mp3', 'wav', 'm4a', 'aac', 'flac', 'aiff', 'ogg'],
};
// Clicking these would run something, not open a document: she shows them in their folder instead.
const RUNS = /\.(app|command|sh|bash|zsh|tool|workflow|scpt|applescript|pkg|mpkg|dmg|exe|msi|bat|cmd|ps1|vbs|js|jse|wsf|lnk|url|jar|py|rb|pl|reg|scr|com|cpl)$/i;
// Folders she doesn't look into: hidden ones, Library / AppData, and the insides of apps and libraries.
const SKIP = /(^|[\\/])(\.[^\\/]*|Library|AppData|node_modules|[Cc]aches?|[^\\/]*[ _-][Cc]ache|Temp|tmp|[^\\/]+\.(app|bundle|framework|plugin|photoslibrary|musiclibrary|tvlibrary|imovielibrary|fcpbundle|logicx|band|xcodeproj|xcworkspace|sparsebundle|lproj|xcassets))[\\/]/;

// Build output and copies made by tools: kept, but listed after your own files (it's rarely what you mean).
const LATER = /[\\/](dist|build|release|out|target|vendor|Pods|DerivedData|coverage|bin|obj)[\\/]/;

const home = homedir();
let last = []; // the latest list's full paths, in the order shown

/** The page's query, made safe; null if it isn't one. */
export function checkQuery(q) {
  if (!q || typeof q !== 'object') return null;
  const words = Array.isArray(q.words)
    ? q.words.filter((w) => typeof w === 'string').map((w) => w.replace(/[^\p{L}\p{N} ._-]/gu, '').trim().slice(0, 40)).filter((w) => w.length >= 2).slice(0, 4)
    : [];
  const kind = KINDS.includes(q.kind) ? q.kind : 'any';
  const day = (v) => (Number.isInteger(v) && v >= 0 && v <= 3660 ? v : null);
  const from = day(q.from), to = day(q.to);
  if (!words.length && kind === 'any') return null;
  return { words, kind, from, to: from !== null && to !== null && to < from ? to : null };
}

/** Start of the day `n` days ago (n = 1: today 00:00; n = 2: yesterday 00:00). */
const dayStart = (n) => { const d = new Date(); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() - (n - 1)); return d; };

const run = (file, args, ms = 10_000) => new Promise((res) => {
  execFile(file, args, { timeout: ms, maxBuffer: 32 * 1024 * 1024, windowsHide: true }, (err, out) => res(err && !out ? [] : String(out).split(/\r?\n/).filter(Boolean)));
});

// --- macOS: Spotlight ---------------------------------------------------------------------------------------
function macQuery(q, inside) {
  const parts = q.words.map((w) => (inside ? `kMDItemTextContent == "${w}*"cdw` : `kMDItemFSName == "*${w}*"cd`));
  const types = { pdf: 'com.adobe.pdf', image: 'public.image', video: 'public.movie', audio: 'public.audio', folder: 'public.folder' };
  if (q.kind !== 'any') {
    const byExt = `(${EXT[q.kind]?.map((e) => `kMDItemFSName == "*.${e}"c`).join(' || ')})`;
    parts.push(types[q.kind] ? (EXT[q.kind] ? `(kMDItemContentTypeTree == "${types[q.kind]}" || ${byExt.slice(1, -1)})` : `kMDItemContentTypeTree == "${types[q.kind]}"`) : byExt);
  }
  const iso = (d) => d.toISOString().replace(/\.\d+Z$/, 'Z');
  if (q.from) parts.push(`kMDItemFSContentChangeDate >= $time.iso(${iso(dayStart(q.from))})`);
  if (q.from && q.to) parts.push(`kMDItemFSContentChangeDate < $time.iso(${iso(dayStart(q.to))})`);
  return parts.join(' && ');
}
// Spotlight hands back each match's date and type with its path, so she never touches the file itself: no
// "Mimi would like to access your Documents" prompt. The date is printed the way your Mac shows times
// ("2026-12-04 3:23:03 PM +0000", 12 or 24 hours, the AM/PM word in your language), so it's read loosely.
const PM = /^(pm|p\.?m\.?|nachm\.?|下午|午後|오후|م|ب\.ظ)$/i, AM = /^(am|a\.?m\.?|vorm\.?|上午|午前|오전|ص|ق\.ظ)$/i;
function macDate(s) {
  const m = s.match(/(\d{4})-(\d{2})-(\d{2})\s+(\d{1,2}):(\d{2}):(\d{2})\s*([^\s+-]*)\s*([+-])(\d{2})(\d{2})/u);
  if (!m) return 0;
  let h = Number(m[4]);
  if (PM.test(m[7]) && h < 12) h += 12;
  if (AM.test(m[7]) && h === 12) h = 0;
  const offset = (m[8] === '-' ? -1 : 1) * (Number(m[9]) * 60 + Number(m[10]));
  return Date.UTC(+m[1], +m[2] - 1, +m[3], h, +m[5], +m[6]) - offset * 60_000;
}
async function macSearch(q, inside) {
  const lines = await run('/usr/bin/mdfind', ['-onlyin', home, '-attr', 'kMDItemFSContentChangeDate', '-attr', 'kMDItemContentType', macQuery(q, inside)]);
  return lines.map((line) => {
    const at = line.indexOf('   kMDItem');
    const path = at < 0 ? line : line.slice(0, at);
    const rest = at < 0 ? '' : line.slice(at);
    const date = rest.match(/kMDItemFSContentChangeDate = (.*?)(?:\s{3}kMDItem|$)/)?.[1] ?? '';
    return { path, modified: macDate(date), folder: /kMDItemContentType = public\.folder\b/.test(rest) };
  });
}

/** Is the system's search index off? (Off = no results, and she should say why.) */
export async function searchOff() {
  if (process.platform === 'darwin') {
    const out = (await run('/usr/bin/mdutil', ['-s', '/System/Volumes/Data'], 5000)).join(' ');
    return /disabled/i.test(out);
  }
  if (process.platform === 'win32') {
    const out = (await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', '(Get-Service -Name WSearch -ErrorAction SilentlyContinue).Status'], 5000)).join(' ').trim();
    return !!out && !/^running$/i.test(out);
  }
  return false;
}

// --- Windows: Windows Search ----------------------------------------------------------------------------------
function winSql(q, inside) {
  const parts = [`SCOPE='file:${home.replace(/\\/g, '/')}'`];
  for (const w of q.words) parts.push(inside ? `CONTAINS(System.Search.Contents, '"${w}*"')` : `System.FileName LIKE '%${w}%'`);
  const kinds = { image: 'picture', video: 'video', audio: 'music', folder: 'folder' };
  if (q.kind !== 'any') {
    const byExt = EXT[q.kind] ? `System.FileExtension IN (${EXT[q.kind].map((e) => `'.${e}'`).join(', ')})` : '';
    parts.push(kinds[q.kind] ? (byExt ? `(System.Kind = '${kinds[q.kind]}' OR ${byExt})` : `System.Kind = '${kinds[q.kind]}'`) : byExt);
  }
  const at = (d) => d.toISOString().replace('T', ' ').replace(/\.\d+Z$/, '');
  if (q.from) parts.push(`System.DateModified >= '${at(dayStart(q.from))}'`);
  if (q.from && q.to) parts.push(`System.DateModified < '${at(dayStart(q.to))}'`);
  return `SELECT TOP 2000 System.ItemPathDisplay, System.DateModified, System.ItemType FROM SystemIndex WHERE ${parts.join(' AND ')}`;
}
async function winSearch(q, inside) {
  // Words are letters, digits, spaces, '.', '_' and '-' only (checkQuery), so they can't break out of the quotes.
  const script = `[Console]::OutputEncoding=[Text.Encoding]::UTF8;$c=New-Object -ComObject ADODB.Connection;`
    + `$c.Open("Provider=Search.CollatorDSO;Extended Properties='Application=Windows';");`
    + `$r=$c.Execute("${winSql(q, inside).replace(/"/g, '""')}");`
    // path <tab> date as ms since 1970 <tab> type ("Directory" for a folder): the index has them, so no file is touched.
    + `while(-not $r.EOF){$d=$r.Fields.Item(1).Value;$ms=if($d){([DateTimeOffset]$d.ToUniversalTime()).ToUnixTimeMilliseconds()}else{0};`
    + `$r.Fields.Item(0).Value+[char]9+$ms+[char]9+$r.Fields.Item(2).Value;$r.MoveNext()}`;
  const lines = await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script]);
  return lines.map((line) => {
    const [path, ms, type] = line.split('\t');
    return { path, modified: Number(ms) || 0, folder: /^(directory|file folder|folder)$/i.test(type ?? '') };
  });
}

// --- Both ------------------------------------------------------------------------------------------------------
const kindOf = (path, folder) => {
  if (folder) return 'folder';
  const e = extname(path).slice(1).toLowerCase();
  return Object.keys(EXT).find((k) => EXT[k].includes(e)) ?? 'any';
};

/** Matches → your own files only, newest first, with what the list shows. Nothing here opens or reads a file. */
function tidy(found, inside, skip = new Set()) {
  const out = [];
  for (const { path: p, modified, folder } of found.slice(0, 3000)) {
    const rel = relative(home, p);
    const name = basename(p);
    if (!p || !rel || rel.startsWith('..') || SKIP.test(sep + rel) || skip.has(p)) continue;
    // Skip Windows Explorer metadata files (desktop.ini, thumbs.db) that show up in SystemIndex queries.
    if (process.platform === 'win32' && /^(desktop\.ini|thumbs\.db)$/i.test(name)) continue;
    out.push({ path: p, name, where: dirname(rel) === '.' ? '~' : join('~', dirname(rel)), modified, kind: kindOf(p, folder), inside });
  }
  const later = (f) => (LATER.test(f.path) ? 1 : 0);
  return out.sort((a, b) => later(a) - later(b) || b.modified - a.modified);
}

/** Search. Returns { files: [...up to 5], total } (paths stay here; the page gets names and folders). */
export async function findFiles(raw) {
  const q = checkQuery(raw);
  if (!q) return { error: 'nothing to look for' };
  const search = process.platform === 'darwin' ? macSearch : process.platform === 'win32' ? winSearch : null;
  if (!search) return { error: "i can't search files on this computer" };
  const byName = tidy(await search(q, false), false);
  let found = byName;
  // Fewer than a full list by name: fill up with files that have the words inside (not for "any image from today").
  if (byName.length < SHOW && q.words.length) found = [...byName, ...tidy(await search(q, true), true, new Set(byName.map((f) => f.path)))];
  last = found.slice(0, SHOW).map((f) => f.path);
  if (!found.length && (await searchOff())) return { files: [], total: 0, off: true };
  return { files: found.slice(0, SHOW).map(({ path: _p, ...f }) => f), total: found.length };
}

/** The n-th file of the latest list (never a path from the page). */
export const pick = (n) => (Number.isInteger(n) && n >= 0 && n < last.length ? last[n] : null);
export const runsSomething = (path) => RUNS.test(path);
