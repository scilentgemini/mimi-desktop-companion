// What kind of thing you're doing, from the name of the app in front (only if you've switched "Notice which app
// I'm using" on). Mimi uses it to talk sensibly ("still coding?"), and to know when to keep quiet: she never starts
// a conversation during a call, a presentation or a film. Matched on the app's id and name; anything unknown is
// just "other" (she still knows the name).

export type AppKind = 'code' | 'design' | 'browser' | 'call' | 'present' | 'chat' | 'music' | 'video' | 'writing' | 'game' | 'other';
export type CurrentApp = { name: string; kind: AppKind; since: number };

// Lower-case pieces of an app's id or name → its kind. First match wins, so specific ones come first.
const KINDS: [AppKind, string[]][] = [
  ['call', ['zoom', 'teams', 'facetime', 'webex', 'gotomeeting', 'skype', 'whereby', 'around', 'tuple']],
  ['present', ['keynote', 'powerpnt', 'powerpoint', 'pitch.com', 'presentation']],
  ['code', ['vscode', 'visual studio', 'code', 'cursor', 'xcode', 'jetbrains', 'intellij', 'webstorm', 'pycharm', 'android studio', 'sublime', 'nova', 'zed', 'terminal', 'iterm', 'warp', 'ghostty', 'windowsterminal', 'powershell', 'cmd', 'github desktop', 'tower', 'fork']],
  ['design', ['figma', 'sketch', 'photoshop', 'illustrator', 'indesign', 'affinity', 'blender', 'after effects', 'aftereffects', 'premiere', 'davinci', 'final cut', 'canva', 'procreate', 'pixelmator', 'cinema 4d', 'spline']],
  ['chat', ['slack', 'discord', 'messages', 'whatsapp', 'telegram', 'signal', 'mail', 'outlook', 'spark', 'thunderbird']],
  ['music', ['spotify', 'music', 'itunes', 'tidal', 'deezer', 'logic', 'garageband', 'ableton', 'fl studio']],
  ['video', ['vlc', 'iina', 'quicktime', 'tv', 'netflix', 'infuse', 'mpv', 'plex']],
  ['writing', ['pages', 'word', 'winword', 'notes', 'notion', 'obsidian', 'bear', 'ulysses', 'textedit', 'scrivener', 'docs', 'craft']],
  ['browser', ['safari', 'chrome', 'brave', 'firefox', 'arc', 'edge', 'opera', 'vivaldi', 'orion']],
  ['game', ['steam', 'epic games', 'minecraft', 'battle.net', 'roblox']],
];

export function kindOf(name: string, id = ''): AppKind {
  const hay = `${id} ${name}`.toLowerCase();
  // Short keys must be whole words ("arc" is the Arc browser, not part of "search"; "word" isn't "Passwords").
  const has = (k: string) => (k.length <= 5 ? new RegExp(`(^|[^a-z])${k.replace('.', '\\.')}($|[^a-z])`).test(hay) : hay.includes(k));
  for (const [kind, keys] of KINDS) if (keys.some(has)) return kind;
  return 'other';
}

/** Moments when she must not pipe up on her own (reminders you set still come through). */
export const isQuietApp = (kind: AppKind | undefined) => kind === 'call' || kind === 'present' || kind === 'video';

const DOING: Record<AppKind, string> = {
  code: 'coding', design: 'designing', browser: 'browsing the web', call: 'on a call', present: 'presenting',
  chat: 'messaging people', music: 'listening to music', video: 'watching something', writing: 'writing',
  game: 'playing a game', other: 'using an app',
};

/** For her prompt: "Your friend is coding in Visual Studio Code, for about 25 minutes now." */
export function appNote(app: CurrentApp | null, now = Date.now()): string {
  if (!app) return '';
  const min = Math.round((now - app.since) / 60_000);
  const how = min < 2 ? 'just now' : `for about ${min} minutes now`;
  const quiet = isQuietApp(app.kind) ? ' Keep it very short and low-key.' : '';
  // "only if it fits": the bigger Cloudflare model named the app in nearly every reply ("…chat with you in brave").
  return `Your friend is ${doingIn(app)} right now, ${how}. Mention it only when it fits the conversation, not in every reply.${quiet}`;
}

const doingIn = (app: CurrentApp) => (app.kind === 'other' ? `using ${app.name}` : `${DOING[app.kind]} in ${app.name}`);

/**
 * "what am i doing?", "which app am i in?", "can you see what i'm doing?", "guess what i'm up to". Answered by code,
 * not the language model: her small model used a known app name in only 2–6 answers out of 9–15 when asked
 * (it kept answering "i can't see your screen"), and this answer is a plain fact.
 */
export function asksWhatImDoing(message: string): boolean {
  const m = message.toLowerCase().replace(/[’']/g, '');
  return /\b(what (am i|im|i am) (doing|up to|working on)|whats? (am )?i (doing|up to)|guess what (im|i am) (doing|up to)|(which|what) (app|program|application)( am i| im| i am)? (in|using|on)|can you see (what|my screen|me)|do you know what (im|i am) doing)\b/.test(m);
}

/** Her answer to that, when she knows the app. "can you see…?" gets the honest version: not the screen, just the app. */
export function answerWhatImDoing(app: CurrentApp, message = ''): string {
  const doing = doingIn({ ...app, name: app.name.toLowerCase() });
  const ask: Record<AppKind, string> = {
    code: "how's it going?", design: 'what are you making?', browser: 'find anything good?', call: "i'll be quiet.",
    present: 'good luck!', chat: 'say hi from me!', music: 'good song?', video: 'is it good?', writing: "how's it coming along?",
    game: 'are you winning?', other: 'what are you up to in there?',
  };
  if (/\bsee\b/i.test(message)) return `not your screen, no! but i know you're ${doing}. ${ask[app.kind]}`;
  const openers = [`you're ${doing} right now!`, `looks like you're ${doing}!`, `you're ${doing}, aren't you?`];
  return `${openers[Math.floor(Math.random() * openers.length)]} ${ask[app.kind]}`;
}

/** Something to start a conversation about, once they've been at it a while (initiative.ts). */
export function appTopic(app: CurrentApp | null, now = Date.now()): { topic: string; fallback: string } | null {
  if (!app || isQuietApp(app.kind) || now - app.since < 10 * 60_000) return null;
  const fallback: Record<AppKind, string> = {
    code: "how's the coding going?", design: 'ooh, what are you designing?', browser: 'find anything interesting out there?',
    chat: 'chatting with friends?', music: 'what are we listening to?', writing: "how's the writing going?",
    game: 'are you winning?', other: `what are you up to in ${app.name}?`, call: '', present: '', video: '',
  };
  return { topic: `they've been ${DOING[app.kind]} in ${app.name} for a while: ask about it, curious and light`, fallback: fallback[app.kind] };
}
