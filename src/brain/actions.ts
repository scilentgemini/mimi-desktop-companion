// Mimi's hands: the few things she may DO on your computer. A fixed list on purpose: she can open an app or a
// website, search the web, find your files (list them; you click to open one: files.ts), control music and volume,
// and check the battery. Never commands, messages or payments, and she never reads, changes or deletes a file.
//
// Two ways a message becomes an action, both checked against this list before anything runs:
//   - quickCommand(): fixed phrases ("pause", "skip this song", "louder") handled by code: instant and always right.
//     Her small model got 2 of these wrong in testing ("skip this song" → previous track, "mute" → volume down).
//   - the model's form step (keeper.ts `action` field) for things that need understanding ("can you open figma for
//     me?", "search for the best pizza in mumbai"): 18/20 right in testing, and it correctly ignored talk ABOUT apps.
// The body asks before opening an app or website for the first time (needsConfirm), then remembers the yes.

export const ACTION_TYPES = [
  'open_app', 'open_website', 'web_search', 'find_file',
  'play_pause', 'next_track', 'previous_track',
  'volume_up', 'volume_down', 'mute', 'battery',
] as const;
export type ActionType = (typeof ACTION_TYPES)[number];
export type Action = { type: ActionType; target?: string };

const TARGETED: ActionType[] = ['open_app', 'open_website', 'web_search', 'find_file'];

/** Fixed commands, matched by code. Only whole, clear requests: "i love this song" is not "skip". */
export function quickCommand(message: string): Action | null {
  const m = ` ${message.toLowerCase().replace(/[’']/g, '').replace(/[^a-z0-9% ]/g, ' ').replace(/\s+/g, ' ').trim()} `;
  const please = '(?:please |mimi |can you |could you )*';
  const rules: [RegExp, ActionType][] = [
    [new RegExp(`^ ${please}(skip|next)( (this|the))?( song| track)?( please)? $`), 'next_track'],
    [new RegExp(`^ ${please}(next|skip) (song|track)( please)? $`), 'next_track'],
    [new RegExp(`^ ${please}(previous|last|go back)( to the previous)?( song| track)?( please)? $`), 'previous_track'],
    [new RegExp(`^ ${please}(un)?mute( (it|the sound|the music|sound|audio))?( please)? $`), 'mute'],
    [new RegExp(`^ ${please}(pause|resume|stop|play)( (it|the|my|some))?( music| song| track)?( please)? $`), 'play_pause'],
    [new RegExp(`^ ${please}(louder|(turn |volume )?up( the volume| it)?|turn it up|volume up)( a bit| please)* $`), 'volume_up'],
    [new RegExp(`^ ${please}(quieter|softer|(turn |volume )?down( the volume| it)?|turn it down|volume down)( a bit| please)* $`), 'volume_down'],
    [/ (how much battery|battery (level|left|status)|whats my battery|hows my battery|am i charging)/, 'battery'],
  ];
  for (const [re, type] of rules) if (re.test(m)) return { type };
  return null;
}

/**
 * Did your words actually ask for this? The model's form step suggests an action; this decides. Bigger models read
 * too much into a message (Llama 70B turned "what time is it?" into a battery check and "what is the capital of
 * japan?" into a web search), so each kind of action needs a word that belongs to it, and an app or site to open
 * must be named in the message.
 */
export function askedFor(a: Action, message: string): boolean {
  const m = message.toLowerCase();
  const says = (re: RegExp) => re.test(m);
  switch (a.type) {
    case 'web_search': return says(/\b(search|look(ing)? ?(it |that |this )?up|google|duckduckgo|find (me|out)|browse)\b/);
    case 'find_file': return says(/\b(find|where|locate|look(ing)? for|search my|dig up|files?|folders?)\b/);
    case 'battery': return says(/\b(battery|charge|charging|charged|power|plugged)\b/);
    case 'volume_up': case 'volume_down': case 'mute':
      return says(/\b(volume|louder|quieter|softer|loud|quiet|sound|mute|unmute|turn (it )?(up|down))\b/);
    case 'play_pause': case 'next_track': case 'previous_track':
      return says(/\b(music|song|track|play|pause|resume|stop|skip|next|previous|spotify|album|playlist)\b/);
    case 'open_app': case 'open_website': {
      // The thing to open must be in what you said: "open figma" → figma. Its first word is enough ("youtube" for
      // "youtube.com", "visual" for "visual studio code").
      const name = (a.target ?? '').toLowerCase().replace(/^https?:\/\/(www\.)?/, '').split(/[\s./]/)[0];
      return name.length >= 2 && m.includes(name);
    }
  }
}

/** Make the model's action (or anything else) safe: a type from the list, a short plain target where one is needed. */
export function normalizeAction(raw: unknown): Action | null {
  const o = (raw ?? {}) as Record<string, unknown>;
  const type = ACTION_TYPES.find((t) => t === o.type);
  if (!type) return null;
  if (!TARGETED.includes(type)) return { type };
  const target = typeof o.target === 'string' ? o.target.replace(/\p{Cc}/gu, '').trim().slice(0, 120) : '';
  return target ? { type, target } : null; // "open" without saying what: nothing to do
}

/** "youtube" → https://www.youtube.com, "github.com/foo" → https://github.com/foo. Only http(s); null if unclear. */
export function siteUrl(target: string): string | null {
  let t = target.trim().toLowerCase().replace(/^(the )?/, '').replace(/ (website|site|page)$/, '');
  if (!t || /\s/.test(t)) return null; // "my bank" etc.: too vague to guess an address
  if (/^[a-z][a-z0-9+.-]*:/.test(t) && !/^https?:\/\//.test(t)) return null; // file:, javascript:, mailto:… never
  if (!t.includes('.') && t.includes('/')) return null; // "foo/bar": not an address
  if (!/^https?:\/\//.test(t)) t = `https://${t.includes('.') ? t : `www.${t}.com`}`;
  try {
    const u = new URL(t);
    return u.protocol === 'https:' || u.protocol === 'http:' ? u.toString() : null;
  } catch {
    return null;
  }
}

/** What she'd be allowed once you say yes: an app by name, a website by host. */
export function permissionKey(a: Action): string | null {
  if (a.type === 'open_app') return `app:${a.target!.toLowerCase()}`;
  if (a.type === 'open_website') {
    const url = siteUrl(a.target!);
    return url ? `site:${new URL(url).hostname.replace(/^www\./, '')}` : null;
  }
  return null; // music, volume, search, battery: harmless, never asked
}

/** In her bubble when asking first: "open spotify?" */
export function askLine(a: Action): string {
  if (a.type === 'open_app') return `want me to open ${a.target}?`;
  const url = a.target ? siteUrl(a.target) : null;
  return `want me to open ${url ? new URL(url).hostname.replace(/^www\./, '') : a.target}?`;
}

/** What she says as she does it. */
export function doingLine(a: Action): string {
  switch (a.type) {
    case 'open_app': return `on it! opening ${a.target!.toLowerCase()}.`;
    case 'open_website': return `opening ${a.target!.toLowerCase()}!`;
    case 'web_search': return `searching for "${a.target}"!`;
    case 'find_file': return ''; // she answers with what she found instead
    case 'play_pause': return 'done!';
    case 'next_track': return 'skipping!';
    case 'previous_track': return 'going back a song!';
    case 'volume_up': return 'a bit louder!';
    case 'volume_down': return 'a bit quieter.';
    case 'mute': return 'done.';
    case 'battery': return ''; // she answers with the number instead
  }
}
