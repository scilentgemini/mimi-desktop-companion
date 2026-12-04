// Updates: Mimi checks this repository's published GitHub Releases for a newer version of herself. She only
// *offers* it ("a newer me is out! update?"); nothing is downloaded or changed until you say yes.
//
//   Windows  electron-updater (the standard Electron updater): downloads the new installer and runs it silently,
//            then she starts again as the new version.
//   macOS    her own small swap: the app isn't signed with an Apple Developer ID, and macOS's own updater refuses
//            unsigned apps. So she downloads the release's .zip, checks it against the SHA-512 the release publishes
//            (latest-mac.yml), unpacks it next to herself, swaps the two apps and relaunches. If she can't (running
//            from the disk image, or the Applications folder isn't writable for you) she opens the download page.
//            Because the app is unsigned, macOS may ask again for the microphone after an update.
//
// Drafts are never seen (GitHub doesn't show them to anyone else), so a version reaches people only when it's
// published on the Releases page. Pre-releases count: all of Mimi's releases are pre-releases for now.
import { app, net, shell } from 'electron';
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { accessSync, constants, createReadStream, createWriteStream, existsSync, renameSync, rmSync, utimesSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';

const REPO = 'scilentgemini/mimi-desktop-companion';
const PAGE = `https://github.com/${REPO}/releases`;
// MIMI_UPDATE_FEED: a different releases list (same shape as GitHub's), only for testing the Mac swap locally.
const FEED = process.env.MIMI_UPDATE_FEED;
const mac = process.platform === 'darwin';
// Launch Services' own tool: the macOS database behind app icons, names and "Open with".
const LSREGISTER = '/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister';

/** '0.10.1' > '0.9.3'. Anything after a '-' (0.3.0-beta) is ignored: Mimi's versions are plain numbers. */
export function newer(a, b) {
  const p = (v) => String(v).replace(/^v/, '').split('-')[0].split('.').map((n) => Number(n) || 0);
  const [x, y] = [p(a), p(b)];
  for (let i = 0; i < Math.max(x.length, y.length); i++) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) > (y[i] ?? 0);
  return false;
}

const run = (file, args) => new Promise((res) => execFile(file, args, { timeout: 120_000 }, (err, out) => res(err ? { error: err } : { out: String(out).trim() })));

// --- macOS ----------------------------------------------------------------------------------------------------

// latest-mac.yml (written by electron-builder): top-level `version`, `path` (the .zip) and its `sha512`.
function readYml(text) {
  const field = (k) => text.match(new RegExp(`^${k}: *'?([^'\\s]+)'?`, 'm'))?.[1];
  const version = field('version'), path = field('path'), sha512 = field('sha512');
  return version && sha512 && path?.endsWith('.zip') ? { version, path, sha512 } : null;
}

/**
 * The newest published release with a Mac update in it: { version, url, sha512, page } or null.
 *
 * Not GitHub's API: it allows 60 requests an hour per internet address without logging in, so people sharing an
 * address (an office, some internet providers) got "GitHub said 403". The releases feed and the download links are
 * ordinary pages without that limit (Windows' updater reads the same feed). The feed lists published releases only
 * (pre-releases included, drafts never).
 */
async function macLatest() {
  if (FEED) return macLatestFromFeed();
  const res = await net.fetch(`${PAGE}.atom`);
  if (!res.ok) throw new Error(`GitHub said ${res.status}`);
  const tags = [...new Set([...(await res.text()).matchAll(/\/releases\/tag\/([^"<\s]+)/g)].map((m) => decodeURIComponent(m[1])))]
    .sort((a, b) => (newer(a, b) ? -1 : newer(b, a) ? 1 : 0));
  // The newest release normally has it; an older one only if a newer release has no Mac build.
  for (const tag of tags.slice(0, 5)) {
    const r = await net.fetch(`${PAGE}/download/${tag}/latest-mac.yml`);
    if (!r.ok) continue;
    const yml = readYml(await r.text());
    if (yml) return { version: yml.version, url: `${PAGE}/download/${tag}/${yml.path}`, sha512: yml.sha512, page: `${PAGE}/tag/${tag}` };
  }
  return null;
}

/** MIMI_UPDATE_FEED (local tests of the Mac swap only): a releases list shaped like GitHub's API answer. */
async function macLatestFromFeed() {
  const res = await net.fetch(FEED, { headers: { Accept: 'application/vnd.github+json' } });
  if (!res.ok) throw new Error(`GitHub said ${res.status}`);
  let best = null;
  for (const rel of await res.json()) {
    const asset = !rel.draft && rel.assets?.find((a) => a.name === 'latest-mac.yml');
    if (!asset) continue;
    const yml = readYml(await (await net.fetch(asset.browser_download_url)).text());
    const zip = yml && rel.assets.find((a) => a.name === yml.path);
    if (!zip) continue;
    if (!best || newer(yml.version, best.version)) best = { version: yml.version, url: zip.browser_download_url, sha512: yml.sha512, page: rel.html_url };
  }
  return best;
}

/** Where she is installed (/Applications/Mimi.app), or why she can't replace herself there. */
function macBundle() {
  const bundle = resolve(app.getPath('exe'), '..', '..', '..');
  if (!bundle.endsWith('.app')) return { why: 'not an app bundle' };
  if (bundle.startsWith('/Volumes/') || bundle.includes('/AppTranslocation/')) return { why: 'running from the download, not from Applications' };
  try {
    accessSync(dirname(bundle), constants.W_OK);
  } catch {
    return { why: 'no permission to change the Applications folder' };
  }
  return { bundle };
}

/** SHA-512 of a file, base64 (how electron-builder writes it). */
const sha512Of = (file) => new Promise((res, rej) => {
  const h = createHash('sha512');
  createReadStream(file).on('data', (d) => h.update(d)).on('end', () => res(h.digest('base64'))).on('error', rej);
});

async function macInstall(found, onProgress) {
  const where = macBundle();
  if (!where.bundle) return { ok: false, manual: true, why: where.why };
  const { bundle } = where;
  const parent = dirname(bundle), name = basename(bundle);
  // Staging sits next to her (same disk), so the swap is two renames, not a copy.
  const stage = join(parent, `.${name}.update`), old = join(parent, `.${name}.old`), zip = join(app.getPath('temp'), `mimi-${found.version}.zip`);
  try {
    // 1. Download, with progress.
    const res = await net.fetch(found.url);
    if (!res.ok || !res.body) throw new Error(`download failed (${res.status})`);
    const total = Number(res.headers.get('content-length')) || 0;
    const out = createWriteStream(zip);
    let got = 0, last = -1;
    for await (const chunk of res.body) {
      if (!out.write(chunk)) await new Promise((r) => out.once('drain', r));
      got += chunk.length;
      const pct = total ? Math.floor((got / total) * 100) : 0;
      if (pct !== last) onProgress((last = pct));
    }
    await new Promise((r, j) => out.end((e) => (e ? j(e) : r())));
    // 2. Is it exactly the file the release lists?
    if ((await sha512Of(zip)) !== found.sha512) throw new Error("the download didn't match the release");
    // 3. Unpack and check it's really her, at the version offered, and intact.
    rmSync(stage, { recursive: true, force: true });
    if ((await run('/usr/bin/ditto', ['-x', '-k', zip, stage])).error) throw new Error('could not unpack it');
    const fresh = join(stage, name);
    const plist = join(fresh, 'Contents', 'Info.plist');
    const read = async (k) => (await run('/usr/bin/plutil', ['-extract', k, 'raw', '-o', '-', plist])).out;
    if (!existsSync(plist) || (await read('CFBundleIdentifier')) !== 'tech.mauveine.mimi' || (await read('CFBundleShortVersionString')) !== found.version) {
      throw new Error("the download isn't the expected version of Mimi");
    }
    if ((await run('/usr/bin/codesign', ['--verify', '--deep', fresh])).error) throw new Error('the new app is damaged');
    await run('/usr/bin/xattr', ['-dr', 'com.apple.quarantine', fresh]); // usually not there; never ask "are you sure?"
    // 4. Swap: the running app keeps working from its moved files until it exits.
    rmSync(old, { recursive: true, force: true });
    renameSync(bundle, old);
    try {
      renameSync(fresh, bundle);
    } catch (e) {
      renameSync(old, bundle); // put her back as she was
      throw e;
    }
  } catch (e) {
    return { ok: false, error: String(e?.message ?? e) };
  } finally {
    rmSync(zip, { force: true });
    rmSync(stage, { recursive: true, force: true });
  }
  // 5. Tell macOS the app at this path changed, the way Sparkle (the usual Mac updater) does: a fresh modification
  //    date so Finder notices, and Launch Services re-reads it, so a new icon or name shows without waiting for its
  //    cache. Nice to have only: the update is already in place, so neither may fail it.
  try {
    const now = new Date();
    utimesSync(bundle, now, now);
  } catch {
    // Finder catches up by itself later
  }
  await run(LSREGISTER, ['-f', bundle]); // errors come back as { error } and are ignored
  // 6. Start the new her (same path, new app). The old copy is removed on that next start (cleanup()).
  app.relaunch();
  app.exit(0);
  return { ok: true };
}

// --- Windows (electron-updater) -------------------------------------------------------------------------------

let winUpdater = null;
async function windows() {
  if (winUpdater) return winUpdater;
  const { autoUpdater } = (await import('electron-updater')).default;
  autoUpdater.autoDownload = false; // she asks first
  autoUpdater.autoInstallOnAppQuit = false;
  autoUpdater.allowPrerelease = true;
  autoUpdater.logger = null;
  return (winUpdater = autoUpdater);
}

// --- Both -----------------------------------------------------------------------------------------------------

/** Updates work in the installed app (and in a local test with MIMI_UPDATE_FEED), not in dev. */
export const updatable = () => (app.isPackaged || !!process.env.MIMI_UPDATE_FEED) && (mac || process.platform === 'win32');

let found = null; // the newer version last found: { version, page, ... }

/** Looks for a newer version. Resolves with { version, page } or null (up to date); throws when offline etc. */
export async function check() {
  if (!updatable()) return null;
  if (mac) {
    const latest = await macLatest();
    found = latest && newer(latest.version, app.getVersion()) ? latest : null;
  } else {
    const u = await windows();
    const r = await u.checkForUpdates();
    found = r?.isUpdateAvailable ? { version: r.updateInfo.version, page: `${PAGE}/tag/v${r.updateInfo.version}` } : null;
  }
  return found && { version: found.version, page: found.page };
}

/**
 * Downloads and installs the version check() found, then restarts her. Resolves only if that didn't happen:
 * { ok: false, error } (try again later) or { ok: false, manual: true, why } (she opened the download page instead).
 */
export async function install(onProgress) {
  if (!found) return { ok: false, error: 'no update found' };
  if (mac) {
    const r = await macInstall(found, onProgress);
    if (r.manual) shell.openExternal(found.page ?? PAGE);
    return r;
  }
  try {
    const u = await windows();
    const progress = (p) => onProgress(Math.floor(p.percent));
    u.on('download-progress', progress);
    try {
      await u.downloadUpdate();
    } finally {
      u.off('download-progress', progress);
    }
    u.quitAndInstall(true, true); // silent installer, then start her again
    return { ok: true };
  } catch (e) {
    return { ok: false, error: String(e?.message ?? e) };
  }
}

/** macOS: remove what an update left behind (the previous app, a half-unpacked one). Call once at startup. */
export function cleanup() {
  if (!mac || !app.isPackaged) return;
  const where = macBundle();
  if (!where.bundle) return;
  const parent = dirname(where.bundle), name = basename(where.bundle);
  for (const left of [`.${name}.old`, `.${name}.update`]) rmSync(join(parent, left), { recursive: true, force: true });
}
