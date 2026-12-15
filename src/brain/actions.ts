// Mimi's hands: the few things she may DO on your computer. A fixed list on purpose: she can open an app or a
// website, search the web, find your files (list them; you click to open one: files.ts), control and identify music,
// change the volume,
// check the battery, and work the computer itself (lock, screen off, sleep, dark mode, empty the trash, quit an app,
// show the desktop, open display or startup settings) or answer about it (free space, online, memory, CPU, startup
// apps, OS/version and uptime), or react to music. Her computer optimization check is read-only: it reports possible
// improvements but changes nothing.
// Never commands typed by you, messages or payments, and she never reads, changes or deletes a file (emptying the
// trash is asked first, every time).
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
  'volume_up', 'volume_down', 'mute', 'battery', 'music_reaction', 'now_playing',
  'switch_speaker', 'switch_mic', 'switch_audio', 'audio_info',
  // The computer itself (electron/system.js): controls, then quick answers.
  'lock_screen', 'screen_off', 'sleep', 'dark_mode', 'light_mode', 'switch_theme', 'empty_trash', 'quit_app', 'show_desktop', 'display_settings', 'startup_settings',
  'storage', 'disk_space', 'online', 'memory', 'cpu', 'optimize_check', 'os_info', 'uptime',
] as const;
export type ActionType = (typeof ACTION_TYPES)[number];
export type Action = { type: ActionType; target?: string; incognito?: boolean };

const TARGETED: ActionType[] = ['open_app', 'open_website', 'web_search', 'find_file', 'quit_app'];
// Actions that accept an optional target (empty/omitted means "be smart: toggle or show the picker").
const OPTIONAL_TARGETED: ActionType[] = ['switch_speaker', 'switch_mic', 'switch_audio', 'audio_info'];

/** A clear request for Quiet mode while focusing. No duration means a standard 25-minute session. */
export function focusSessionMinutes(message: string): number | null {
  const m = message.toLowerCase().trim().replace(/[.!?]+$/g, '').replace(/\s+/g, ' ');
  const lead = String.raw`(?:(?:hey )?mimi[:,]?\s*)?(?:please\s+)?`;
  const tail = String.raw`(?:\s+please)?`;
  const duration = String.raw`(\d{1,3})\s*[- ]?\s*(minutes?|mins?|hours?|hrs?)`;
  const requests = [
    new RegExp(`^${lead}(?:give me|allow me|set aside|reserve)\\s+${duration}\\s+(?:(?:to|for)\\s+focus(?:\\s+time)?|(?:of\\s+)?focus(?:\\s+(?:time|session))?)${tail}$`),
    new RegExp(`^${lead}(?:start|begin)\\s+(?:a\\s+)?${duration}\\s+focus(?:\\s+(?:session|mode|time))?${tail}$`),
    new RegExp(`^${lead}(?:start|begin)\\s+(?:a\\s+)?focus(?:\\s+(?:session|mode|time))?\\s+for\\s+${duration}${tail}$`),
    new RegExp(`^${lead}focus\\s+for\\s+${duration}${tail}$`),
  ];
  for (const request of requests) {
    const match = m.match(request);
    if (!match) continue;
    const minutes = Number(match[1]) * (/^h/.test(match[2]) ? 60 : 1);
    return minutes;
  }
  if (new RegExp(`^${lead}(?:start|begin)\\s+(?:a\\s+)?focus(?:\\s+(?:session|mode|time))?${tail}$`).test(m)) return 25;
  return null;
}

/** Clear requests to end a timed focus session, kept distinct from ordinary Quiet mode. */
export function focusSessionStopRequest(message: string): boolean {
  const m = message.toLowerCase().trim().replace(/[.!?]+$/g, '').replace(/\s+/g, ' ');
  const lead = String.raw`(?:(?:hey )?mimi[:,]?\s*)?(?:please\s+)?`;
  const tail = String.raw`(?:\s+please)?`;
  return new RegExp(`^${lead}(?:stop|end|cancel)\\s+(?:(?:my|the)\\s+)?focus(?:\\s+(?:session|timer|mode|time))?${tail}$`).test(m)
    || new RegExp(`^${lead}stop\\s+focusing${tail}$`).test(m);
}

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
  return systemCommand(m, please) ?? audioCommand(m, please);
}

/** Explicit private-window requests use code so they work even when the selected brain cannot return actions. */
export function privateBrowserRequest(message: string): Action | null {
  const m = message.toLowerCase();
  if (!/\b(open|launch|start|switch to|take me to|go to)\b/.test(m)
    || !/\b(incognito|in[- ]private|private(?: (browsing|window|mode|tab))?)\b/.test(m)) return null;
  const browsers: [RegExp, string][] = [
    [/\bbrave(?: browser)?\b/, 'Brave Browser'],
    [/\b(?:google )?chrome\b/, 'Google Chrome'],
    [/\b(?:microsoft )?edge\b/, 'Microsoft Edge'],
    [/\b(?:mozilla )?firefox\b/, 'Firefox'],
  ];
  const browser = browsers.find(([pattern]) => pattern.test(m));
  return browser ? { type: 'open_app', target: browser[1], incognito: true } : null;
}

// Real English words that happen to be 1 edit away from a command verb (e.g. "lunch" ↔ "launch", "oven" ↔ "open").
const NOT_TYPO = new Set([
  'oven', 'omen', 'oped', 'lunch', 'pen', 'one', 'plan', 'part', 'past', 'post', 'look', 'lack', 'lick', 'luck',
  'mate', 'mile', 'mode', 'more', 'most', 'note', 'nose', 'pose', 'rose', 'spot', 'step', 'slap', 'slip', 'slot',
  'slow', 'ship', 'shop', 'shot', 'suit', 'fine', 'fond', 'fund', 'kind', 'mind', 'wind', 'wine',
]);

/**
 * Damerau-Levenshtein distance <= 1 for short command verbs (e.g. "oprn"/"opne"/"opn" → "open",
 * "luanch" → "launch", "swich" → "switch", "clsoe" → "close"). Skips real English look-alikes
 * and requires the first letter to match (or be swapped with the second) to avoid false triggers.
 */
export function isCloseVerb(word: string, targets: readonly string[]): boolean {
  const w = word.toLowerCase();
  if (NOT_TYPO.has(w)) return false;
  for (const t of targets) {
    if (w === t) return true;
    if (t.length < 4 || Math.abs(w.length - t.length) > 1) continue;
    const sameStart = w[0] === t[0] || (w.length >= 2 && w[0] === t[1] && w[1] === t[0]);
    if (!sameStart) continue;
    // Transposition of two adjacent letters (e.g. "opne" ↔ "open", "luanch" ↔ "launch").
    if (w.length === t.length) {
      let diffs = 0;
      const pos: number[] = [];
      for (let i = 0; i < w.length; i++) if (w[i] !== t[i]) { diffs++; pos.push(i); }
      if (diffs === 1) return true;
      if (diffs === 2 && pos[1] === pos[0] + 1 && w[pos[0]] === t[pos[1]] && w[pos[1]] === t[pos[0]]) return true;
    } else {
      // One insertion or deletion (e.g. "opn" ↔ "open", "openn" ↔ "open").
      const [shorter, longer] = w.length < t.length ? [w, t] : [t, w];
      let i = 0, j = 0, skipped = false;
      while (i < shorter.length && j < longer.length) {
        if (shorter[i] === longer[j]) { i++; j++; }
        else if (skipped) break;
        else { skipped = true; j++; }
      }
      if (i === shorter.length) return true;
    }
  }
  return false;
}

const OPEN_VERBS = ['open', 'launch'] as const;
const ACTION_VERBS = [
  'open', 'launch', 'switch', 'focus', 'activate', 'bring', 'move', 'start', 'play', 'pause', 'resume', 'optimize', 'diagnose',
  'stop', 'skip', 'next', 'previous', 'turn', 'make', 'change', 'raise', 'lower', 'increase', 'decrease',
  'mute', 'unmute', 'lock', 'empty', 'clear', 'clean', 'quit', 'close', 'exit', 'shut', 'kill', 'hide',
  'show', 'minimize', 'minimise', 'visit', 'swap', 'toggle', 'sleep', 'find', 'search',
] as const;

/** Clear app-launch requests are actions even when the selected brain answers conversationally instead. */
export function appOpenRequest(message: string): Action | null {
  const request = message.trim().replace(/[,.!?]+$/g, '')
    .replace(/(?:[\s,]+(?:for me|for you|please|now|thanks|thank you))+$/i, '').trim();
  const lead = String.raw`(?:(?:hey )?mimi[:,]?\s+)?(?:(?:can|could|would) you\s+|please\s+|i want (?:you to|to)\s+|i'd like (?:you to|to)\s+)*`;
  let match = request.match(new RegExp(`^${lead}(?:open|launch|switch to)\\s+(.+?)$`, 'i'))
    ?? request.match(new RegExp(`^${lead}(?:bring|move)\\s+(.+?)\\s+(?:to (?:the )?front|forward|to (?:the )?foreground)$`, 'i'))
    ?? request.match(new RegExp(`^${lead}(?:focus|activate)\\s+(.+?)$`, 'i'))
    ?? request.match(/^i want\s+(.+?)\s+open$/i);
  // Catch a single-letter typo on the leading open/launch verb (e.g. "oprn edge", "opne chrome", "luanch brave").
  if (!match) {
    const typo = request.match(new RegExp(`^${lead}([a-z]{3,8})\\s+(.+?)$`, 'i'));
    if (typo && isCloseVerb(typo[1], OPEN_VERBS)) match = [typo[0], typo[2]];
  }
  if (!match) return null;
  let target = match[1].replace(/[,.!?]+$/g, '').trim();
  const explicitlyApp = /^(?:app|application)\s+/i.test(target) || /\s+(?:app|application)$/i.test(target);
  target = target.replace(/^(?:app|application)\s+/i, '').replace(/\s+(?:app|application)$/i, '').trim();
  if (!target || target.length > 60 || !/^[\p{L}\p{N} ._+&'()-]+$/u.test(target)) return null;

  const website = /^(?:the )?(?:website|site|page)\s+/i.test(target) || /\s+(?:website|site|page)$/i.test(target)
    || /^(?:https?:\/\/|www\.)/i.test(target) || /\b[\w-]+\.(?:com|org|net|edu|gov|io|ai|co|tv|dev|app)\b/i.test(target);
  if (website) {
    const address = target.replace(/^(?:the )?(?:website|site|page)\s+/i, '').replace(/\s+(?:website|site|page)$/i, '').trim();
    return siteUrl(address) ? { type: 'open_website', target: address } : null;
  }

  const webNames = new Set([
    'amazon', 'chatgpt', 'claude', 'duckduckgo', 'facebook', 'github', 'gmail', 'google',
    'instagram', 'linkedin', 'netflix', 'reddit', 'tiktok', 'twitch', 'twitter', 'wikipedia', 'youtube',
  ]);
  if (!explicitlyApp && webNames.has(target.toLowerCase())) return null;

  const aliases: Record<string, string> = {
    brave: 'Brave Browser', 'brave browser': 'Brave Browser',
    chrome: 'Google Chrome', 'chrome browser': 'Google Chrome', 'google chrome': 'Google Chrome',
    edge: 'Microsoft Edge', 'edge browser': 'Microsoft Edge', 'microsoft edge': 'Microsoft Edge',
    firefox: 'Firefox', 'firefox browser': 'Firefox',
    safari: 'Safari', 'safari browser': 'Safari',
  };
  return { type: 'open_app', target: aliases[target.toLowerCase()] ?? target };
}

// Things that sound like "quit X" but aren't apps.
const NOT_APPS = /^(it|this|that|this one|that one|the chat|chat|you|yourself|mimi|now|already|everything|all|it all|the window|window|this window|tab|this tab|smoking|drinking|my job|the job|job|school|college|being|trying|while|for today|for now)$/;

/** The computer itself: lock, screen off, sleep, theme, trash, quit an app, desktop; space, online, memory, CPU. */
function systemCommand(m: string, please: string): Action | null {
  const whole = (body: string) => new RegExp(`^ ${please}${body}( now)?( please)? $`);
  const wholeMaybe = (body: string) => new RegExp(`^ ${please}(?:maybe )?${body}( now)?( please)? $`);
  const device = '(my |our |the |this )?(computer|mac|macbook|laptop|pc|machine)';
  const rules: [RegExp, ActionType][] = [
    [wholeMaybe(`(optimi[sz]e|speed up) ${device}|make ${device} (run )?faster|check ${device} for (?:ways to (?:optimi[sz]e|improve performance|speed it up)|things to optimize|things slowing it down|startup apps)|diagnose ${device}`), 'optimize_check'],
    [/ (?:how|what) can i (?:do to )?(?:optimi[sz]e|speed up) (?:my |our |the |this )?(?:computer|mac|macbook|laptop|pc|machine)\b| (?:how|what) can i (?:do to )?make (?:my |our |the |this )?(?:computer|mac|macbook|laptop|pc|machine) (?:run )?faster /, 'optimize_check'],
    [whole(`(open|show( me)?|go to|take me to) (my |the )?(display|monitor|screen) settings`), 'display_settings'],
    [whole(`(open|show( me)?|go to|take me to|manage) (my |the )?(startup apps?|startup settings|login items?|apps that launch at login|apps that start at sign in)`), 'startup_settings'],
    // Controls: the whole message is the command, so "i forgot to lock my bike" is not one.
    [whole(`lock( it| up| ${device}| (my |the )?screen)?`), 'lock_screen'],
    [whole('(turn|switch|shut) (off )?(the |my )?(screen|display|monitor)( off)?|(screen|display|monitor) off'), 'screen_off'],
    [whole(`(put |send )${device} to sleep|sleep ${device}|(make |let )${device} (go to )?sleep|${device} (go to )?sleep`), 'sleep'],
    [whole('((turn|switch) on |switch to |use |enable |go |turn |change to )?dark (mode|theme)( on)?|(turn|switch) off light (mode|theme)|(turn|switch) light (mode|theme) off'), 'dark_mode'],
    [whole('((turn|switch) on |switch to |use |enable |go |turn |change to )?light (mode|theme)( on)?|(turn|switch) off dark (mode|theme)|(turn|switch) dark (mode|theme) off'), 'light_mode'],
    [whole('(toggle|switch|flip|change) (the )?(theme|appearance|dark mode|light mode|dark light mode)'), 'switch_theme'],
    [whole('(empty|clear|clean) (out )?(the |my )?(trash|bin|recycle bin|trash can|rubbish bin)|take out the trash'), 'empty_trash'],
    [whole('(show (me )?(the |my )?desktop|hide (all |all my |my |every )?(windows?|apps|everything)|minimi[sz]e (everything|all|all( my)? windows)|clear (my |the )?screen)'), 'show_desktop'],
    // Questions: a clear phrase anywhere in the message.
    [/ (what s|whats|what is|whos|who is) (taking|using|eating|hogging) (up )?(all )?(my |the )?(space|storage|disk)| (manage|open|show( me)?) (my )?storage /, 'storage'],
    [/ how much (free |disk |storage )?(space|storage) (do i have|have i got|is left|left|is free|free|on my|do i have left)| how much (disk|free|storage) space| (free|disk) space | (is|how full is) (my |the )?(disk|drive|storage|ssd|hard drive|computer|mac|laptop) (full|almost full)| how full is (my |the )?(disk|drive|storage|ssd|hard drive|computer|mac|laptop) | am i (running )?out of (space|storage)/, 'disk_space'],
    [/ am i (online|offline|connected)| (is|s) (the |my )?(internet|wifi|wi fi|network|connection) (working|down|up|ok|okay|on|off|out)| (do i have|is there|have i got) (the )?(internet|a connection|wifi|wi fi|signal)| (internet|wifi|wi fi) (check|status) | whats my connection/, 'online'],
    [/ how much (memory|ram)| (memory|ram) (usage|left|free|use|pressure|status|check|stats|info)| (check|whats|what is|hows|how is) (my |the )?(memory|ram)( status| usage)?| (whats|what is|who is|whos) (using|eating|hogging) (all )?(my |the )?(memory|ram)| is my (memory|ram) full/, 'memory'],
    [/ (cpu|processor) (usage|load|use|status|check|stats|info)| (check|whats|what is|hows|how is) (my |the )?(cpu|processor)( status| usage| load)?| how busy is (my |the )?(cpu|processor|computer|mac|laptop|pc)| (whats|what is|who is|whos) (using|eating|hogging) (all )?(my |the )?(cpu|processor)| why is my (computer|mac|macbook|laptop|pc|fan) (so |being )?(slow|hot|loud|laggy|lagging)| (my )?(fans?|computer|mac|laptop) (is |are )?(so )?(loud|hot) /, 'cpu'],
    [/ (what|which) (operating )?system (am i (running|using|on)|is this|do i have)| (what|which) os( am i (running|using|on)| is this| do i have)?| what is (my )?(os|operating system)| what version (of )?(windows|macos|mac os|linux)| what version is my (computer|mac|macbook|laptop|pc) running/, 'os_info'],
    [/ how long has (my |the )?(computer|mac|macbook|laptop|pc|machine) been (on|running)| (computer|mac|macbook|laptop|pc|machine) uptime| how long since (my |the )?(computer|mac|macbook|laptop|pc|machine) (started|booted)/, 'uptime'],
    [whole("(tell me )?(whats|what is)( currently)? playing( right now)?( (on|in) (youtube|spotify|music))?|(what|which) (song|track|music) is (playing( right now)?|this)|(what is the )?(song|track|music) title|name this (song|track)|identify (this )?(song|track)"), 'now_playing'],
    [whole('(?:(dance|groove) (to|with) (the |my )?(music|song|track)|react to (the |my )?(music|song|track)|do a (little )?dance to (the |my )?(music|song|track))'), 'music_reaction'],
  ];
  for (const [re, type] of rules) if (re.test(m)) return { type };
  // "quit spotify", "close zoom": a running app, by the name you use (main finds it among open apps).
  const quit = m.match(new RegExp(`^ ${please}(quit|close|exit|shut down|kill) (the app |the program |app )?(.+?)( app| application| program)?( please| for me)? $`));
  if (quit && !NOT_APPS.test(quit[3]) && quit[3].length <= 40) return { type: 'quit_app', target: quit[3] };
  return null;
}

/** Audio device queries and switches, including vague phrases like "switch my speaker" or "use my monitor". */
function audioCommand(m: string, please: string): Action | null {
  // Read-only status / list queries.
  if (/ (what|which) (speaker|speakers|audio output|sound output|output device|headphones) (am i (using|on)|is (active|selected|on|default|being used))| (list|show( me)?) (all )?(my )?(speakers|audio outputs?|output devices) /.test(m)) {
    return { type: 'audio_info', target: 'output' };
  }
  if (/ (what|which) (mic|microphone|audio input|input device) (am i (using|on)|is (active|selected|on|default|being used))| (list|show( me)?) (all )?(my )?(mics|microphones|audio inputs?|input devices) /.test(m)) {
    return { type: 'audio_info', target: 'input' };
  }
  if (/ (what|which) (audio|sound) (device|devices) (am i (using|on)|do i have|are (connected|available|active))| (list|show( me)?) (all )?(my )?(audio|sound) devices| audio (status|info|devices) /.test(m)) {
    return { type: 'audio_info' };
  }

  const cleanTarget = (raw?: string) => {
    const t = (raw ?? '').replace(/\b(please|for me|right now|now|instead)\b/g, '').replace(/\s+/g, ' ').trim();
    return t && t.length <= 60 ? t : undefined;
  };

  // Explicit mic switch: "switch my mic", "change microphone to yeti", "use my headset mic".
  const micTo = m.match(new RegExp(`^ ${please}(?:switch|change|swap|toggle|set|move|put) (?:my |the )?(?:mic|microphone|audio input|sound input|input device|input)(?: device)?(?: (?:to|over to) (.+?))?(?: please| for me| now)? $`));
  if (micTo) return { type: 'switch_mic', target: cleanTarget(micTo[1]) };
  const useMic = m.match(new RegExp(`^ ${please}(?:use|switch to|pick) (?:my |the )?(.+?) (?:mic|microphone)(?: please| for me| now)? $`));
  if (useMic) return { type: 'switch_mic', target: cleanTarget(useMic[1]) };
  if (/ (wrong (mic|microphone|input)|cant hear me.*(mic|microphone)|swap my mic|change my mic) /.test(m)) {
    return { type: 'switch_mic' };
  }

  // Explicit speaker/output switch: "switch my speaker", "change output to monitor", "put sound on my headphones".
  const spkTo = m.match(new RegExp(`^ ${please}(?:switch|change|swap|toggle|set|move|put) (?:my |the )?(?:speaker|speakers|audio output|sound output|output device|output|playback)(?: device)?(?: (?:to|over to|on|onto) (.+?))?(?: please| for me| now)? $`));
  if (spkTo) return { type: 'switch_speaker', target: cleanTarget(spkTo[1]) };
  const soundOn = m.match(new RegExp(`^ ${please}(?:put|send|play|route|move|switch) (?:the |my )?(?:sound|audio) (?:to|over to|on|onto|through) (?:my |the )?(.+?)(?: please| for me| now)? $`));
  if (soundOn) return { type: 'switch_speaker', target: cleanTarget(soundOn[1]) };
  const useSpk = m.match(new RegExp(`^ ${please}(?:use|switch to|switch over to) (?:my |the )?((?:.* )?(?:speakers?|headphones?|earphones?|earbuds?|airpods?|headset|monitor|screen|display|tv|hdmi|bluetooth|realtek)(?: .*)?)(?: please| for me| now)? $`));
  if (useSpk && !/\b(mic|microphone)\b/.test(useSpk[1])) {
    return { type: 'switch_speaker', target: cleanTarget(useSpk[1]) };
  }
  if (/ (sound|audio) is coming (out of|from) the wrong| wrong (speaker|speakers|output)| cant hear (anything )?(from|in|on|through) (my |the )?(headphones?|earbuds?|airpods?|speakers?|monitor) /.test(m)) {
    const hint = m.match(/(headphones?|earbuds?|airpods?|speakers?|monitor|headset)/)?.[1];
    return { type: 'switch_speaker', target: cleanTarget(hint) };
  }

  // Completely vague audio switch: "switch my audio", "change sound device", "switch audio to ...".
  const audioTo = m.match(new RegExp(`^ ${please}(?:switch|change|swap|toggle|pick|choose) (?:my |the )?(?:audio|sound)(?: device| source)?(?: (?:to|over to) (.+?))?(?: please| for me| now)? $`));
  if (audioTo) return { type: 'switch_audio', target: cleanTarget(audioTo[1]) };
  if (/ (wrong (audio|sound)( device)?|fix my (audio|sound)) /.test(m)) return { type: 'switch_audio' };

  return null;
}

/** Asked every time (never remembered): putting the computer to sleep, emptying the trash. */
export const askEveryTime = (a: Action) => a.type === 'sleep' || a.type === 'empty_trash';

const size = (bytes: number) => (bytes >= 1e9 ? `${(bytes / 1e9).toFixed(bytes < 1e10 ? 1 : 0)} GB` : `${Math.round(bytes / 1e6)} MB`);
type Info = Record<string, unknown> & { top?: { name: string; value: number }[] };

function optimizeResult(info: Info): string {
  const diskFree = Number(info.diskFree), diskTotal = Number(info.diskTotal);
  const memoryFreePct = Number(info.memoryFreePct), cpuBusy = Number(info.cpuBusy);
  if (![diskFree, diskTotal, memoryFreePct, cpuBusy].every(Number.isFinite) || diskTotal <= 0) {
    return "i couldn't get a complete computer check. i didn't change anything; please try again.";
  }
  const diskPct = Math.round((diskFree / diskTotal) * 100);
  const startupError = typeof info.startupError === 'string' ? info.startupError : '';
  const startupApps = Array.isArray(info.startupApps)
    ? info.startupApps.filter((name): name is string => typeof name === 'string' && !!name.trim())
    : [];
  const startupTotal = Math.max(startupApps.length, Number(info.startupTotal) || 0);
  const startupText = startupError
    ? `i couldn't check startup apps: ${startupError}`
    : startupTotal
      ? `${startupTotal} app${startupTotal === 1 ? '' : 's'} start at sign-in${startupApps.length ? ` (${startupApps.slice(0, 5).join(', ')}${startupTotal > 5 ? ', and others' : ''})` : ''}.`
      : 'no startup apps were listed.';
  const suggestions: string[] = [];
  if (diskPct < 10) suggestions.push('disk space is low; review Storage settings and large files');
  if (memoryFreePct < 15) suggestions.push('memory is tight; review the top memory users and close only apps you recognize');
  if (cpuBusy > 80) suggestions.push('CPU was busy in this brief sample; check again before closing anything');
  if (startupTotal > 5) suggestions.push('review startup apps; keep security, backup and driver apps enabled');
  const conclusion = suggestions.length
    ? `possible improvements: ${suggestions.join('; ')}.`
    : startupError ? 'no issue stood out in the checks i could complete.' : 'nothing stands out right now.';
  return `read-only check: ${size(diskFree)} disk space free (${diskPct}%). ${memoryFreePct}% of memory is free${resourceUsers(info.memoryTop, 'memory')}. `
    + `CPU was ${cpuBusy}% busy in a half-second sample${resourceUsers(info.cpuTop, 'cpu')}. ${startupText} `
    + `${conclusion} i didn't change any settings or delete anything.`;
}

/** What she says after one of the computer's controls or answers, from what main found out. '' = use doingLine. */
export function resultLine(a: Action, info: Info = {}): string {
  switch (a.type) {
    case 'lock_screen':
      if (info.note === 'nopassword') return "screen's off, but your computer doesn't ask for a password, so it isn't really locked. you can turn that on in system settings → lock screen.";
      if (info.note === 'delay') return `screen's off. it only locks after ${Math.max(1, Math.round(Number(info.seconds) / 60))} min though (system settings → lock screen makes it instant).`;
      return 'locked! see you soon.';
    case 'screen_off': return 'screen off! move the mouse to wake it.';
    case 'sleep': return 'night night, computer!';
    case 'dark_mode': case 'light_mode': case 'switch_theme': return info.dark ? 'dark mode on!' : 'light mode on!';
    case 'empty_trash': return 'trash emptied!';
    case 'quit_app': return `closed ${info.app ?? a.target}!`;
    case 'show_desktop': return "there's your desktop!";
    case 'storage': return 'opening storage settings: it shows what takes up the most.';
    case 'display_settings': return 'opening display settings so you can adjust your displays there.';
    case 'startup_settings': return "opening startup settings so you can choose which apps launch when you sign in.";
    case 'disk_space': {
      const free = Number(info.free), total = Number(info.total);
      if (!total) return '';
      return `you have ${size(free)} free of ${size(total)}.${free / total < 0.1 ? " that's getting tight! say \"what's taking up space?\" and i'll show you." : ''}`;
    }
    case 'online':
      if (!info.network) return "you're offline: no network at all.";
      if (!info.online) return "you're on a network, but the internet isn't answering.";
      return `yep, you're online${info.via === 'wifi' ? ' over wi-fi' : info.via === 'cable' ? ' over a cable' : info.via === 'phone' ? " through your phone" : ''}!`;
    case 'memory': {
      const pct = Number(info.freePct);
      const top = resourceUsers(info.top, 'memory');
      return `${pct}% of your memory is free.${top}${pct < 15 ? ' closing a few apps would help.' : ''}`;
    }
    case 'cpu': {
      const busy = Number(info.busy);
      const top = resourceUsers(info.top, 'cpu');
      return `your processor is ${busy}% busy.${top}${busy < 15 ? " it's taking it easy." : ''}`;
    }
    case 'optimize_check': return optimizeResult(info);
    case 'os_info':
      return info.build
        ? `you're running ${String(info.name)} (build ${String(info.build)}).`
        : info.version ? `you're running ${String(info.name)} ${String(info.version)}.` : `you're running ${String(info.name)}.`;
    case 'uptime': {
      let seconds = Math.max(0, Math.floor(Number(info.seconds) || 0));
      const days = Math.floor(seconds / 86400); seconds %= 86400;
      const hours = Math.floor(seconds / 3600); seconds %= 3600;
      const minutes = Math.floor(seconds / 60);
      const units: [number, string][] = [[days, 'day'], [hours, 'hour'], [minutes, 'minute']];
      const parts = units
        .filter(([count]) => count > 0)
        .slice(0, 2)
        .map(([count, unit]) => `${count} ${unit}${count === 1 ? '' : 's'}`);
      return `your computer has been running for ${parts.length ? `${parts.slice(0, -1).join(', ')}${parts.length > 1 ? ' and ' : ''}${parts.at(-1)}` : 'less than a minute'}.`;
    }
    case 'now_playing':
    case 'music_reaction': {
      const dancing = a.type === 'music_reaction';
      const mediaText = (value: unknown) => typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, 120) : '';
      const title = mediaText(info.title);
      const artist = mediaText(info.artist);
      const details = title ? `${title}${artist ? ` by ${artist}` : ''}` : '';
      const source = info.player === 'YouTube' ? 'on YouTube' : `in ${String(info.player)}`;
      if (info.playing && info.player === 'YouTube') {
        if (!dancing) return details ? `"${title}" is playing on YouTube.` : `something is playing on YouTube${info.titleUnavailable ? ", but i couldn't get the title" : ''}.`;
        return details
          ? `ooh, "${title}" is playing on YouTube! i can't hear the video, but it's dance time.`
          : `ooh, YouTube's playing in your browser${info.titleUnavailable ? ", but i couldn't get the title" : ''}. i can't hear the video, but it's dance time.`;
      }
      if (info.playing) {
        if (!dancing) return details ? `"${details}" is playing ${source}.` : `music is playing ${source}${info.titleUnavailable ? ", but i couldn't get the title" : ''}.`;
        return details
          ? `ooh, "${details}" is playing in ${String(info.player)}! i can't hear it, but it's dance time.`
          : `ooh, music is playing in ${String(info.player)}${info.titleUnavailable ? ", but i couldn't get the title" : ''}. i can't hear it, but it's dance time.`;
      }
      if (info.player === 'YouTube') return "i found YouTube in your browser, but its video isn't playing right now.";
      return info.player
        ? `i can't hear it, but ${String(info.player)} isn't playing right now.`
        : "i couldn't find Spotify, Music, or a YouTube tab to check.";
    }
    default: return '';
  }
}

function resourceUsers(raw: unknown, kind: 'memory' | 'cpu'): string {
  if (!Array.isArray(raw)) return '';
  const users = raw
    .filter((item): item is { name: string; value: number } =>
      !!item && typeof item.name === 'string' && typeof item.value === 'number' && Number.isFinite(item.value) && item.value > 0)
    .slice(0, 3)
    .map(({ name, value }) => `${name} (${kind === 'memory' ? size(Number(value)) : `${Number(value).toFixed(1)}%`})`);
  if (!users.length) return '';
  const list = users.length < 2 ? users[0] : `${users.slice(0, -1).join(', ')} and ${users.at(-1)}`;
  return ` top ${kind === 'memory' ? 'memory users' : 'CPU users'}: ${list}.`;
}

/**
 * Did your words actually ask for this? The model's form step suggests an action; this decides. Bigger models read
 * too much into a message (Llama 70B turned "what time is it?" into a battery check and "what is the capital of
 * japan?" into a web search), so each kind of action needs a word that belongs to it, and an app or site to open
 * must be named in the message.
 */
export function askedFor(a: Action, message: string, recentMessages: string[] = []): boolean {
  const m = message.toLowerCase();
  const says = (re: RegExp) => re.test(m);
  const actionWords = /\b(open|launch|switch to|focus|activate|bring|move|start|play|pause|resume|optimi[sz]e|diagnose|stop|skip|next|previous|turn|put|make|change|set|raise|lower|increase|decrease|mute|unmute|lock|empty|clear|clean|quit|close|exit|shut|kill|hide|show|minimi[sz]e|get|pull up|look up|take me|go to|visit)\b/;
  const leadWord = m.replace(/^(?:(?:hey )?mimi[:,]?\s*)?(?:please\s+)?/, '').match(/^([a-z]+)/)?.[1] ?? '';
  const hasCloseActionWord = m.split(/[^a-z]+/).some((w) => w.length >= 3 && isCloseVerb(w, ACTION_VERBS));
  const directRequest = /^(?:(?:hey )?mimi[:,]?\s*)?(?:please\s+)?(?:open|launch|switch|focus|activate|bring|move|start|play|pause|resume|optimi[sz]e|diagnose|stop|skip|next|previous|turn|put|make|change|set|raise|lower|increase|decrease|mute|unmute|lock|empty|clear|clean|quit|close|exit|shut|kill|hide|show|minimi[sz]e|get|pull up|look up|take me|go to|visit)\b/.test(m)
    || (leadWord.length >= 3 && isCloseVerb(leadWord, ACTION_VERBS))
    || (/\b(?:can|could|would) (?:you|we)\b/.test(m) && (actionWords.test(m) || hasCloseActionWord))
    || (/\b(?:i want|i'd like|i need) you to\b/.test(m) && (actionWords.test(m) || hasCloseActionWord))
    || (/\b(?:let's|lets|let us)\b/.test(m) && (actionWords.test(m) || hasCloseActionWord))
    || (/\b(?:can|could|would) (?:this|that|it) be\b/.test(m) && says(/\b(quieter|softer|louder|darker|lighter)\b/));
  switch (a.type) {
    case 'web_search': return says(/\b(search|look(ing)? ?(it |that |this )?up|google|duckduckgo|find (me|out)|browse)\b/);
    case 'find_file': return says(/\b(find|where|locate|look(ing)? for|search my|dig up|files?|folders?)\b/);
    case 'battery': return says(/\b(battery|charge|charging|charged|power|plugged)\b/);
    case 'volume_up': case 'volume_down': case 'mute':
      return directRequest && says(/\b(volume|louder|quieter|softer|loud|quiet|sound|mute|unmute|turn (it )?(up|down))\b/);
    case 'play_pause': case 'next_track': case 'previous_track':
      return directRequest && says(/\b(music|song|track|play|pause|resume|stop|skip|next|previous|spotify|album|playlist)\b/);
    case 'lock_screen': return directRequest && says(/\block/);
    case 'screen_off': return directRequest && says(/\b(screen|display|monitor)\b/);
    case 'sleep': return directRequest && says(/\bsleep\b/) && says(/\b(computer|mac|macbook|laptop|pc|machine)\b/);
    case 'dark_mode': case 'light_mode': case 'switch_theme': return directRequest && says(/\b(dark|light|theme|appearance)\b/);
    case 'empty_trash': return directRequest && says(/\b(trash|bin|recycle)\b/);
    case 'quit_app': {
      const name = (a.target ?? '').toLowerCase().split(/\s/)[0];
      const refersBack = /\b(it|that|one)\b/.test(m) && recentMessages.some((text) => text.toLowerCase().includes(name));
      return directRequest && says(/\b(quit|close|exit|shut|kill)\b/) && name.length >= 2 && (m.includes(name) || refersBack);
    }
    case 'show_desktop': return directRequest && says(/\b(desktop|hide|minimi[sz]e|windows)\b/);
    case 'storage': case 'disk_space': return says(/\b(space|storage|disk|drive|full|ssd)\b/);
    case 'display_settings': return directRequest && says(/\b(display|monitor|screen) settings\b/);
    case 'startup_settings':
      return directRequest && says(/\b(startup|login items?|launch at login|start at sign-in)\b/);
    case 'online': return says(/\b(online|offline|internet|wi-?fi|connected|connection|network)\b/);
    case 'memory': return says(/\b(memory|ram)\b/);
    case 'cpu': return says(/\b(cpu|processor|slow|busy|fans?|hot|loud|lag)/);
    case 'optimize_check':
      return says(/\b(optimi[sz]e|speed up|faster|diagnose|check|performance)\b/)
        && says(/\b(computer|mac|macbook|laptop|pc|machine)\b/);
    case 'os_info': return says(/\b(os|operating system)\b|\bwhat version (of |is )?(windows|macos|mac os|linux|my computer|my mac|my laptop)|\bwhat version is my (computer|mac|macbook|laptop|pc) running/);
    case 'uptime': return says(/\buptime\b|\bhow long\b.*\b(computer|mac|macbook|laptop|pc|machine)\b|\b(computer|mac|macbook|laptop|pc|machine)\b.*\b(been on|running|booted|started)\b/);
    case 'music_reaction': return says(/\b(dance|groove|react)\b/) && says(/\b(music|song|track)\b/) && !says(/\bdo you (dance|groove|react)\b/);
    case 'switch_speaker':
      return says(/\b(audio|sound|speaker|speakers|headphone|headphones|earbud|earbuds|airpod|airpods|headset|monitor|screen|display|tv|hdmi|bluetooth|output|playback|hear|device)\b/);
    case 'switch_mic':
      return says(/\b(mic|microphone|input|voice|hear me|headset|audio|device)\b/);
    case 'switch_audio':
      return says(/\b(audio|sound|speaker|speakers|headphone|headphones|earbud|earbuds|airpod|airpods|headset|mic|microphone|output|input|monitor|bluetooth|hear|device)\b/);
    case 'audio_info':
      return says(/\b(audio|sound|speaker|speakers|headphone|headphones|mic|microphone|output|input|device|devices)\b/);
    case 'now_playing':
      return says(/\b(whats|what is)( currently)? playing\b/)
        || (says(/\b(what|which|name|identify|tell me)\b/) && says(/\b(song|track|music|title|artist)\b/) && says(/\b(playing|current|right now|at the moment)\b/));
    case 'open_app': case 'open_website': {
      // The thing to open must be in what you said: "open figma" → figma. Its first word is enough ("youtube" for
      // "youtube.com", "visual" for "visual studio code"). A clear pronoun can refer to an app/site just mentioned.
      const name = (a.target ?? '').toLowerCase().replace(/^https?:\/\/(www\.)?/, '').split(/[\s./]/)[0];
      const refersBack = /\b(it|that|there|same|one)\b/.test(m)
        && recentMessages.some((text) => text.toLowerCase().includes(name));
      return directRequest && name.length >= 2 && (m.includes(name) || refersBack);
    }
  }
}

/** Make the model's action (or anything else) safe: a type from the list, a short plain target where one is needed. */
export function normalizeAction(raw: unknown): Action | null {
  const o = (raw ?? {}) as Record<string, unknown>;
  const type = ACTION_TYPES.find((t) => t === o.type);
  if (!type) return null;
  if (OPTIONAL_TARGETED.includes(type)) {
    const target = typeof o.target === 'string' ? o.target.replace(/\p{Cc}/gu, '').trim().slice(0, 80) : '';
    return target ? { type, target } : { type };
  }
  if (!TARGETED.includes(type)) return { type };
  const target = typeof o.target === 'string' ? o.target.replace(/\p{Cc}/gu, '').trim().slice(0, 120) : '';
  if (!target) return null; // "open" without saying what: nothing to do
  return type === 'open_app' && o.incognito === true
    ? { type, target, incognito: true }
    : { type, target };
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
  if (a.type === 'open_app') return `app:${a.target!.toLowerCase()}${a.incognito ? ':private' : ''}`;
  if (a.type === 'open_website') {
    const url = siteUrl(a.target!);
    return url ? `site:${new URL(url).hostname.replace(/^www\./, '')}` : null;
  }
  return null; // music, volume, search, battery: harmless, never asked
}

/** In her bubble when asking first: "open spotify?" */
export function askLine(a: Action): string {
  if (a.type === 'open_app') return a.incognito
    ? `want me to open a private window in ${a.target}?`
    : `want me to open ${a.target}?`;
  const url = a.target ? siteUrl(a.target) : null;
  return `want me to open ${url ? new URL(url).hostname.replace(/^www\./, '') : a.target}?`;
}

/** What she says as she does it. */
export function doingLine(a: Action): string {
  switch (a.type) {
    case 'open_app': return a.incognito
      ? `on it! opening a private window in ${a.target}.`
      : `on it! opening ${a.target!.toLowerCase()}.`;
    case 'open_website': return `opening ${a.target!.toLowerCase()}!`;
    case 'web_search': return `searching for "${a.target}"!`;
    case 'find_file': return ''; // she answers with what she found instead
    case 'play_pause': return 'done!';
    case 'next_track': return 'skipping!';
    case 'previous_track': return 'going back a song!';
    case 'volume_up': return 'a bit louder!';
    case 'volume_down': return 'a bit quieter.';
    case 'mute': return 'done.';
    case 'music_reaction': return '';
    case 'now_playing': return '';
    case 'battery': return ''; // she answers with the number instead
    default: return ''; // the computer's controls: resultLine
  }
}
