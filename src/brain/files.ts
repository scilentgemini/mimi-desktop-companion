// Finding your files: "find the invoice i made last week" → { words: ['invoice'], kind: 'any', days: 14, since: 7 }.
// Pure logic, no page and no system: the body sends the result to main (electron/main.js findFiles), which searches
// with Spotlight / Windows Search in your home folder and checks these pieces again. Your sentence itself never
// reaches the search, and the file names found never reach her language model.
//
// Two ways a message gets here, like her other hands (actions.ts):
//   - fileRequest(): clear phrases matched by code ("find my …", "where's the … pdf", "search my files for …")
//   - her model's form step (keeper.ts `find_file`), for other wordings; its target goes through fileQuery() too.

export type FileKind = 'any' | 'pdf' | 'image' | 'document' | 'spreadsheet' | 'slides' | 'video' | 'audio' | 'folder';
export const FILE_KINDS: FileKind[] = ['any', 'pdf', 'image', 'document', 'spreadsheet', 'slides', 'video', 'audio', 'folder'];

/** What main searches for. `words`: all must match (name first, then inside); `from`/`to`: days ago, changed between. */
export type FileQuery = { words: string[]; kind: FileKind; from: number | null; to: number | null };

/** One match, as main sends it back. */
export type FoundFile = { name: string; where: string; modified: number; kind: FileKind; inside: boolean };

// Words that name a kind of file. Some also stay search words ("screenshot" is in Mac screenshot names).
const KIND_WORDS: [RegExp, FileKind, boolean][] = [
  [/^pdfs?$/, 'pdf', false],
  [/^(photos?|pictures?|pics?|images?|pngs?|jpe?gs?|heic)$/, 'image', false],
  [/^screenshots?$/, 'image', true],
  [/^(docs?|docx|documents?|word|pages|txt|notes?)$/, 'document', false],
  [/^(spreadsheets?|sheets?|excel|xlsx|csv|numbers)$/, 'spreadsheet', false],
  [/^(presentations?|slides?|decks?|keynote|powerpoint|pptx)$/, 'slides', false],
  [/^(videos?|movies?|clips?|recordings?|mp4|mov)$/, 'video', false],
  [/^(audio|mp3|wav|voice ?memos?|podcasts?)$/, 'audio', false],
  [/^(folders?|directory|directories)$/, 'folder', false],
];

// When: [phrase, changed at most `from` days ago, at least `to` days ago].
const TIMES: [RegExp, number, number | null][] = [
  [/\btoday\b/, 1, null],
  [/\byesterday\b/, 2, 1],
  [/\b(this|past) week\b|\bfew days ago\b|\brecent(ly)?\b|\blately\b/, 7, null],
  [/\blast week\b/, 14, 7],
  [/\b(this|past) month\b/, 31, null],
  [/\blast month\b/, 62, 28],
  [/\b(this|past) year\b/, 366, null],
];

// Everything that isn't what you're looking for: request words, filler, time words.
const FILLER = new Set(`a an the my our your his her their this that these those it its i me we you please pls can could would will
  find found locate look looking for search searching dig up where wheres is are was were did do does put saved save kept keep left
  made make created create wrote write downloaded download exported got get received sent named called titled with about of from in on at
  to into some any one ones file files thing stuff computer mac laptop pc desktop drive disk folder there here which when what
  today yesterday week month year last this past ago few days recently recent lately`.split(/\s+/));

const FILE_WORD = /\b(files?|folders?|pdfs?|docs?|documents?|photos?|pictures?|images?|screenshots?|spreadsheets?|presentations?|slides|decks?|videos?|recordings?|downloads?)\b/;

/**
 * Is this a request to find one of your files? Returns the part that describes it, or null. Strict on purpose:
 * "search for pizza places" is a web search and "find out when…" is a question, so it needs a word about files,
 * "my …", "i made/saved/downloaded…" or "on my computer".
 */
export function fileRequest(message: string): string | null {
  const m = message.toLowerCase().replace(/[’']/g, "'").replace(/\s+/g, ' ').trim();
  const ask = m.match(/\b(?:can you |could you |please |mimi,? )*(find|locate|look for|search (?:my (?:files|computer|mac|laptop|pc) )?for|search my (?:files|computer|mac|laptop|pc)|dig up|where(?:'s| is| are|s)|where did i (?:put|save|leave))\b(.*)$/);
  if (!ask) return null;
  const rest = ask[2].trim();
  if (/^(out|me (a|an|some)|someone|somebody)\b/.test(rest)) return null; // "find out…", "find me a recipe"
  const filey = FILE_WORD.test(m) || /\bsearch my (files|computer|mac|laptop|pc)\b/.test(m)
    || /\b(on|in) (my|this) (computer|mac|laptop|pc|desktop|drive|downloads|documents)\b/.test(m)
    || /\bi (made|saved|downloaded|wrote|created|exported|got|received|scanned)\b/.test(m)
    || (/^(find|locate|dig up|where)/.test(ask[1]) && /^my /.test(rest)) // "find my resume", "where's my passport"
    || ask[1] === 'locate' || ask[1].startsWith('where did i');
  return filey && rest ? rest.replace(/[?!.]+$/, '') : null;
}

/** Your description → search pieces. null when there's nothing to look for ("find my file"). */
export function fileQuery(description: string): FileQuery | null {
  const d = description.toLowerCase().replace(/[’']/g, "'");
  let from: number | null = null, to: number | null = null;
  for (const [re, f, t] of TIMES) if (re.test(d)) { from = f; to = t; break; }
  // A quoted name is kept whole: find "q3 report".
  const quoted = d.match(/["“]([^"”]{2,60})["”]/)?.[1];
  let kind: FileKind = 'any';
  const words: string[] = [];
  for (const raw of (quoted ? d.replace(/["“][^"”]*["”]/, ' ') : d).split(/[^\p{L}\p{N}_.-]+/u)) {
    const w = raw.replace(/^[.-]+|[.-]+$/g, '');
    if (!w) continue;
    const k = KIND_WORDS.find(([re]) => re.test(w));
    if (k) {
      if (kind === 'any') kind = k[1];
      if (k[2]) words.push(w.replace(/s$/, ''));
      continue;
    }
    if (FILLER.has(w)) continue;
    if (w.length < 2) continue;
    words.push(w);
  }
  if (quoted) words.unshift(quoted.trim());
  const clean = [...new Set(words.map(safeWord).filter(Boolean))].slice(0, 4);
  if (!clean.length && kind === 'any') return null;
  return { words: clean, kind, from, to };
}

/** Only letters, digits, spaces, '.', '_' and '-' reach a search (main checks this again). */
export function safeWord(w: string): string {
  return w.replace(/[^\p{L}\p{N} ._-]/gu, '').trim().slice(0, 40);
}

/** What she says about the results (file names stay in the list: they never go into her conversation). */
export function foundLine(q: FileQuery, files: FoundFile[], total: number): string {
  const what = q.words.length ? `"${q.words.join(' ')}"` : `${q.kind === 'image' ? 'image' : q.kind}s`;
  if (!files.length) return `i couldn't find anything like ${what} in your files${q.from ? ' from then' : ''}. try other words?`;
  if (files.length === 1) return 'found it!';
  return total > files.length ? `found ${total}! here are the newest ${files.length}:` : `found ${files.length}!`;
}

/** "2 h ago", "yesterday", "tue", "12 mar", "mar 2024": short, for the list. */
export function whenLabel(ms: number, now = Date.now()): string {
  const d = new Date(ms), n = new Date(now);
  const mins = Math.round((now - ms) / 60_000);
  if (mins < 60) return `${Math.max(1, mins)} min ago`;
  const day = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const days = Math.round((day(n) - day(d)) / 86_400_000);
  if (days === 0) return `${Math.round(mins / 60)} h ago`;
  if (days === 1) return 'yesterday';
  if (days < 7) return d.toLocaleDateString('en', { weekday: 'short' }).toLowerCase();
  if (d.getFullYear() === n.getFullYear()) return d.toLocaleDateString('en', { day: 'numeric', month: 'short' }).toLowerCase();
  return d.toLocaleDateString('en', { month: 'short', year: 'numeric' }).toLowerCase();
}

// --- Opening a folder: "open downloads", "open my mimi folder" ----------------------------------------------

/** Folders every computer has: opened directly (main maps them to the system's own paths). */
export type KnownFolder = 'home' | 'desktop' | 'documents' | 'downloads' | 'pictures' | 'music' | 'videos';
const KNOWN: [RegExp, KnownFolder][] = [
  [/^(home|home folder|user folder)$/, 'home'],
  [/^desktop$/, 'desktop'],
  [/^(documents?|docs)$/, 'documents'],
  [/^downloads?$/, 'downloads'],
  [/^(pictures?|photos?)$/, 'pictures'],
  [/^music$/, 'music'],
  [/^(movies?|videos?)$/, 'videos'],
];

/**
 * "open downloads" → { known: 'downloads' }; "open my mimi folder" → { name: 'mimi' }; else null. A name needs the
 * word "folder" ("open figma" is an app), the standard ones don't ("open downloads").
 */
export function folderRequest(message: string): { known: KnownFolder } | { name: string } | null {
  const m = message.toLowerCase().replace(/[’']/g, "'").replace(/\s+/g, ' ').trim().replace(/[?!.]+$/, '');
  const ask = m.match(/^(?:(?:please|can you|could you|mimi,?|hey mimi,?) )*(?:open|show(?: me)?|go to|take me to|bring up) (?:up )?(?:my |the |our |that |this )?(.+?)(?: (folder|directory))?(?: please)?$/);
  // "open the folder called client work"
  const called = m.match(/^(?:(?:please|can you|could you|mimi,?|hey mimi,?) )*(?:open|show(?: me)?|go to|take me to|bring up) (?:my |the |a )?(?:folder|directory) (?:called|named) (.+?)(?: please)?$/);
  if (called) { const name = safeWord(called[1]); return name.length >= 2 ? { name } : null; }
  if (!ask) return null;
  const what = ask[1].trim();
  const known = KNOWN.find(([re]) => re.test(what))?.[1];
  // Music and Photos are apps too: "open music" is the app, "open my music folder" the folder.
  // "show me the desktop" means hide the windows (actions.ts show_desktop); "open desktop" is the folder.
  if (known === 'desktop' && !ask[2] && /^(?:(?:please|can you|could you|mimi,?|hey mimi,?) )*show\b/.test(m)) return null;
  if (known && (ask[2] || !/^(music|photos?)$/.test(what))) return { known };
  if (known) return null;
  if (!ask[2]) return null;
  const name = safeWord(what.replace(/^(called|named) /, ''));
  return name.length >= 2 ? { name } : null;
}
