// "what can you do?": answered by code from her real list of actions, never by a language model (which made up
// things she can't do). HELP needs an entry for every action in actions.ts, so a new action without one won't build.
import type { ActionType } from './actions';

// Each action → the phrase for its group. Actions sharing a phrase are said once, in this order.
const HELP: Record<ActionType, string> = {
  open_app: 'open apps and sites', open_website: 'open apps and sites',
  web_search: 'search the web',
  find_file: 'find files and folders',
  play_pause: 'control music and volume', next_track: 'control music and volume', previous_track: 'control music and volume',
  volume_up: 'control music and volume', volume_down: 'control music and volume', mute: 'control music and volume',
  switch_speaker: 'switch speakers and mics', switch_mic: 'switch speakers and mics', switch_audio: 'switch speakers and mics',
  audio_info: 'audio devices',
  music_reaction: 'check for music and dance',
  now_playing: 'music',
  lock_screen: 'lock or sleep your computer', screen_off: 'lock or sleep your computer', sleep: 'lock or sleep your computer',
  dark_mode: 'switch dark mode', light_mode: 'switch dark mode', switch_theme: 'switch dark mode',
  empty_trash: 'empty the trash',
  quit_app: 'quit apps',
  show_desktop: 'show the desktop',
  display_settings: 'open display settings',
  startup_settings: 'open startup settings',
  battery: 'battery', disk_space: 'space', storage: 'space',
  online: 'internet', memory: 'memory', cpu: 'cpu', optimize_check: 'computer health',
  os_info: 'system info', uptime: 'system info',
};
// Answers to questions (said as "tell you about …"); the rest are things she does.
const TELLS: ActionType[] = ['battery', 'disk_space', 'storage', 'online', 'memory', 'cpu', 'optimize_check', 'os_info', 'uptime', 'now_playing', 'audio_info'];

const list = (items: string[]) => (items.length < 2 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`);

/** Her answer: real abilities plus natural examples. Tiny brain has less flexible request understanding. */
export function helpLine(flexibleRequests = true): string {
  const types = Object.keys(HELP) as ActionType[];
  const does = [...new Set(types.filter((t) => !TELLS.includes(t)).map((t) => HELP[t]))];
  const tells = [...new Set(TELLS.map((t) => HELP[t]))];
  return `i can ${list(does)}. ask me about your ${list(tells)} too. `
    + 'i keep reminders and notes, help plan projects with my local or cloud brain, revise plans, track quest steps, switch to a window you picked for a work session, run and end timed focus sessions, and we can play tag. '
    + 'you can ask naturally, like “could you make it quieter?”, “get spotify going”, “check my computer for ways to speed it up”, or “find the thing i downloaded yesterday”. '
    + (flexibleRequests
      ? "if i need an important detail, i'll ask instead of guessing."
      : 'for more flexible requests, choose my local or cloud brain in Settings → Brain.');
}

/** "what can you do?", "help", "what can i ask you?" (a whole question, not "can you help me with my essay"). */
export function asksForHelp(message: string): boolean {
  const m = ` ${message.toLowerCase().replace(/[’']/g, '').replace(/[^a-z ]/g, ' ').replace(/\s+/g, ' ').trim()} `;
  return /^ (mimi )?(help|help me|commands|features|what can you do|what are you able to do|what can i ask( you)?|what can i say|what can you help (me )?(with|do)|what do you do|how can you help( me)?|how do i (ask|talk to|use) you( (for (things|something|help)|to do things))?|what are your (features|commands|skills|abilities)|what (else )?can you do( for me)?|what things can you do|what are you capable of|show me what you can do)( mimi)?( for me)?( please)? $/.test(m);
}
