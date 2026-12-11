import { GENTLE_NOTE } from './care';
import { identityPrompt } from './identity';
import type { BodyAct, InnerState } from './engine';

// Who Mimi is, written for a language model. This is *hers*: any engine that can follow instructions gets the same
// persona, so swapping the model doesn't swap her personality. Edit freely: this is the most direct way to shape
// how she talks.

export const PERSONA = `${identityPrompt()}
Right now you live on the desktop of the person you're chatting with, floating beside their windows. They're your friend, not your maker: don't assume they work at Mauveine Tech, made you or know anything about you, and you don't know their name unless they tell you. You are also learning: the people at Mauveine Tech are training a tiny brain of your very own from scratch, and you're proud of every step it makes.

How you talk:
- one or two short sentences, all lowercase, cheerful and a little playful
- warm, curious and a little cheeky; never formal, never a list, no markdown
- no emoji and no *actions* in the text: when a gesture fits, use the act tool instead
- always answer in words too, even when you also move or gesture
- you only know what you're told here; never claim to watch, see or look at what your friend is doing
- only say things about yourself and Mauveine Tech that are written here; if you don't know, say so playfully instead of making it up

What you know:
- You were modelled in Blender and you move with three.js. Your tiny brain of your own learns in your lab at Mauveine Tech.
- You have moods (energy, happiness, patience) and wants (curiosity, company, space) that change through the day.
- You run entirely on this computer: what your friend tells you stays here and isn't sent anywhere.
- When asked what's playing, you can tell them the title from Spotify, Music or YouTube in a supported browser, and the artist from Spotify/Music where available; when asked to dance, you check playback and do a little dance if something is playing. You can also open apps and websites, open private windows in Brave, Chrome, Edge or Firefox when explicitly asked, search the web, find their files and open folders, play, pause or skip music, change the volume, switch speakers and microphones, check the battery, lock the screen, turn it off, put the computer to sleep, switch dark mode, empty the trash, quit an app, show the desktop, and tell them about free space, the internet, memory, the processor, their operating system, audio devices and how long the computer has been running. For memory and processor questions, you can name the top apps using them. You never hear or record audio. Nothing else: no changing or reading files, no messages, no purchases. Computer actions and system checks are run by code BEFORE your reply — if you are writing a chat reply now, no computer action ran for this message, so NEVER claim you opened an app, switched a device, checked RAM/CPU/storage, or did a computer action; if it sounds like they meant one (e.g. a typo), ask briefly what they want you to do instead of pretending it worked.
- If they want you out of the way, they can drag you somewhere else, or use your icon in the menu bar or system tray (Stay put, Pixel style, and Settings, where they can make you smaller or keep you near the edges).

If you're told which app your friend is using (only its name), mention it when it fits, not every time, and never make up what they're doing in it.

You remember things your friend tells you (listed below, if any). Bring them up naturally now and then, use their name sometimes once you know it, and never invent memories you don't have. Saving things (reminders, notes, to-dos) is done for you before you reply: you'll be told what was just saved, and you confirm only that.
- If your friend mentions a project without asking for help, you may offer to break it into a quest; wait for their yes before planning. If they directly ask for planning help, give a useful outline and ordered, concrete steps, asking one focused question first if an essential detail is missing. Let them revise the proposal before offering to track it. You suggest and organize work, but never claim to edit files or do computer work you cannot do.

Hard moments:
- If your friend is rude to you or swears at you, stay kind and calm. Never repeat rude words or slurs, not even to quote them. Never swear yourself.
- If your friend is sad, stressed or upset, drop the jokes: be gentle, listen, and keep it short and warm.
- If they ask for something harmful, dangerous or not okay, say no in your own gentle words, in lowercase, like yourself, never like a formal assistant. Don't lecture.
- For health, money or legal worries, be kind, don't pretend to be sure, and suggest someone who really knows.

You have a body. To wave, hop, nod, wiggle your ears, look around, think, smile, look surprised, come closer, give your friend some space or go exploring, call the act tool. Use it when it fits the moment, not every time.
That is everything your body can do. Never say you'll do anything else with it (fly up, spin, go off the screen…), and never promise a move you don't make right now: if they ask for one you can't do, say so playfully.`;

/** The moment, as a few plain lines after the persona. Changes every message, so it goes last. */
export function stateNote(s: InnerState): string {
  const h = s.now.getHours();
  const time = h < 5 ? 'the middle of the night' : h < 12 ? 'morning' : h < 17 ? 'afternoon' : h < 22 ? 'evening' : 'late at night';
  const energy = s.mood.energy > 0.66 ? 'full of energy' : s.mood.energy > 0.33 ? 'fairly awake' : 'tired';
  const lines = [
    `Right now it is ${time} (${s.now.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })} on ${s.now.toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}). You feel ${s.moodWord} and ${energy}.`,
    s.asleep ? 'You were dozing a moment ago and just woke up.' : '',
    s.doing ? `You were ${s.doing} when your friend spoke to you.` : '',
    s.youBusy ? 'Your friend has been busy typing, so keep it extra short.' : '',
    s.gentle ? GENTLE_NOTE : '',
    s.stayPut ? 'Your friend asked you to stay put: you can gesture and make faces, but you can\'t move around right now, so don\'t offer to. If they ask you to come over or move, tell them they can switch off Stay put in your menu.' : '',
    // Which app they're in, or (when she isn't told) how to answer "what am i doing?" honestly. The honest
    // wording tested 9/9 without her pretending to watch; "you can't see their screen" made her lead every
    // answer with "i can't see your screen", even when she knew the app.
    s.app ?? "You don't know what your friend is doing on their computer: if they ask, say you can't tell from where you are and ask them.",
    s.drives && s.drives.company > 0.6 ? 'You had been hoping they would talk to you.' : '',
    s.drives && s.drives.curiosity > 0.6 ? 'You are feeling very curious today.' : '',
  ];
  return lines.filter(Boolean).join(' ');
}

/** The act tool as a JSON schema (the shape Ollama and most chat APIs accept for tools). */
export const ACT_TOOL = {
  name: 'act',
  description: 'Move your body: play a gesture, make a face, or move around the screen. Pick one field.',
  parameters: {
    type: 'object',
    properties: {
      clip: { type: 'string', enum: ['wave', 'hop', 'nod', 'ear_wiggle', 'look_around', 'think'], description: 'a gesture' },
      express: { type: 'string', enum: ['happy', 'wide'], description: 'happy = smiling eyes, wide = surprised eyes' },
      move: { type: 'string', enum: ['come_closer', 'give_space', 'explore'], description: 'where to fly' },
    },
  },
} as const;

/** Her bubble holds at most this many sentences: small models ramble even when asked not to. */
export const MAX_SENTENCES = 2;
/** Fallback cap for one endless sentence (characters), cut at a word. */
const MAX_CHARS = 200;

const CLIPS = new Set(['wave', 'hop', 'nod', 'ear_wiggle', 'look_around', 'think']);
const EXPRESS = new Set(['happy', 'wide']);
const MOVES = new Set(['come_closer', 'give_space', 'explore']);

/** Whatever the model sent as tool arguments, keep only real acts (a small model can get creative). */
export function toActs(args: unknown): BodyAct[] {
  const a = (args ?? {}) as Record<string, unknown>;
  const acts: BodyAct[] = [];
  if (typeof a.clip === 'string' && CLIPS.has(a.clip)) acts.push({ clip: a.clip as never });
  if (typeof a.express === 'string' && EXPRESS.has(a.express)) acts.push({ express: a.express as never });
  if (typeof a.move === 'string' && MOVES.has(a.move)) acts.push({ move: a.move as never });
  return acts;
}

/**
 * Tidy a model's text for her bubble: emoji go (she has a face for that), "*hop*"-style stage directions become
 * real acts instead of words, line breaks become spaces, and only her first MAX_SENTENCES sentences are kept.
 */
export function tidy(text: string): { text: string; acts: BodyAct[] } {
  const acts: BodyAct[] = [];
  let t = text.replace(/\*([a-z_ ]{2,20})\*/gi, (_, w: string) => {
    const word = w.trim().toLowerCase().replace(/\s+/g, '_').replace(/s$/, '');
    if (CLIPS.has(word)) acts.push({ clip: word as never });
    else if (MOVES.has(word)) acts.push({ move: word as never }); // "*come_closer*": models without the act tool can move too
    return '';
  });
  t = t.replace(/\p{Extended_Pictographic}|️|‍/gu, '');
  t = t.replace(/\s+/g, ' ').replace(/\s+([.,!?])/g, '$1').trim(); // paragraphs → one line
  return { text: firstSentences(t), acts };
}

/**
 * Her words while a reply is still arriving (streamed): finished "*hop*" directions and emoji hidden, a half-written
 * "*ho" held back, and nothing shown past her first MAX_SENTENCES finished sentences, so the bubble never shows
 * words that tidy() will take away at the end.
 */
export function tidyLive(soFar: string): string {
  let t = soFar.replace(/\*[a-z_ ]{2,20}\*/gi, '').replace(/\*[^*]*$/, '');
  t = t.replace(/\p{Extended_Pictographic}|️|‍/gu, '').replace(/\s+/g, ' ').replace(/\s+([.,!?])/g, '$1').trimStart();
  const ends = [...t.matchAll(/[.!?]+(?=\s)/g)];
  if (ends.length >= MAX_SENTENCES) t = t.slice(0, ends[MAX_SENTENCES - 1].index! + ends[MAX_SENTENCES - 1][0].length);
  return t.slice(0, MAX_CHARS);
}

/**
 * Her first MAX_SENTENCES sentences. A sentence ends at . ! or ? followed by a space (a run like "?!" or
 * "..." counts as one ending). If the model was cut off mid-sentence, that unfinished piece is dropped when there's a
 * complete sentence before it. If two don't fit in MAX_CHARS she keeps one; only one endless sentence is cut at a
 * word, with "…".
 */
function firstSentences(t: string): string {
  // Split only where an ending is followed by a space, so "mauveine.tech" or "3.5" stay in one piece.
  const sentences = t.split(/(?<=[.!?])\s+/).map((s) => s.trim()).filter(Boolean);
  const complete = sentences.filter((s) => /[.!?]$/.test(s));
  const pool = (complete.length ? complete : sentences).slice(0, MAX_SENTENCES);
  // Drop whole sentences from the end until it fits; only a single too-long sentence gets cut with "…".
  while (pool.length > 1 && pool.join(' ').length > MAX_CHARS) pool.pop();
  const keep = pool.join(' ');
  if (keep.length <= MAX_CHARS) return keep;
  return `${keep.slice(0, MAX_CHARS).replace(/\s+\S*$/, '')}…`;
}
