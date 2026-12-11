import type { Extracted, Quest } from './memory';
import { ACTION_TYPES, isCloseVerb, normalizeAction } from './actions';

// "Is there something in this message worth keeping?" Asked of the language model as a fixed JSON form before she
// replies. Small models are far more reliable at filling a form than at deciding to call a tool: tested on 12
// messages, the form got all 12 right, while tool calls fired for only 2 of 7 that needed one (she'd *say* "i'll
// remind you" and then not). memory.ts then keeps whatever the form holds.

export const KEEP_SCHEMA = {
  type: 'object',
  properties: {
    name: { type: ['string', 'null'] },
    facts: {
      type: 'array',
      items: { type: 'object', properties: { fact: { type: 'string' }, when: { type: ['string', 'null'] } }, required: ['fact', 'when'] },
    },
    reminder: { type: ['object', 'null'], properties: { what: { type: 'string' }, when: { type: 'string' } }, required: ['what', 'when'] },
    note: { type: ['string', 'null'] },
    todo: { type: ['string', 'null'] },
    done_todo: { type: ['string', 'null'] },
    planning: {
      type: ['object', 'null'],
      properties: {
        title: { type: 'string' },
        outline: { type: 'array', items: { type: 'string' } },
        steps: { type: 'array', items: { type: 'string' } },
      },
      required: ['title', 'outline', 'steps'],
    },
    planning_question: { type: ['string', 'null'] },
    quest: {
      type: ['object', 'null'],
      properties: { title: { type: 'string' }, steps: { type: 'array', items: { type: 'string' } } },
      required: ['title', 'steps'],
    },
    done_quest_step: { type: ['string', 'null'] },
    forget: { type: ['string', 'null'] },
    action: {
      type: ['object', 'null'],
      properties: {
        type: { type: 'string', enum: [...ACTION_TYPES] },
        target: { type: ['string', 'null'] },
        incognito: { type: 'boolean' },
      },
      required: ['type', 'target'],
    },
    action_question: { type: ['string', 'null'] },
  },
  required: ['name', 'facts', 'reminder', 'note', 'todo', 'done_todo', 'planning', 'planning_question', 'quest', 'done_quest_step', 'forget', 'action', 'action_question'],
} as const;

/** The instructions for the form. `openTodos` lets it recognise "done!" about one of them. */
export function keepPrompt(openTodos: string[], knownFacts: string[], currentQuest: Quest | null = null): string {
  const questSteps = currentQuest
    ? currentQuest.steps.map((step, i) => `${i + 1}. ${step.text}${step.doneAt !== undefined ? ' (done)' : ''}`).join('; ')
    : 'none';
  return `You read one message from a person to their desktop companion and fill in what should be kept. Be strict: only fill a field when the message clearly asks for it or clearly states it.
- name: their name, if they say it.
- facts: things about them or their life worth remembering later (plans, likes, people, events, feelings about something), as short third-person facts ("has a big deadline"), with "when" in their words if a time is given, else null. Not greetings, questions or small talk.
- reminder: only if they ask to be reminded. "when" exactly in their words ("at 3pm", "in 20 minutes").
- note: only if they ask to note or write something down.
- todo: only if they ask to add a task to their list.
- done_todo: only if they say they finished one of their open to-dos: ${openTodos.length ? openTodos.map((t) => `"${t}"`).join(', ') : 'none'}.
- planning: only if the current message asks for help planning, outlining, structuring, deciding what to include in a document, or breaking a project into steps. Use earlier turns only to understand references such as "the doc"; don't act on an earlier request again. Return a clear title, 3-5 useful content points for the outline and 3-5 ordered, concrete tasks to do the work. Be specific to the project, do not invent facts, and don't claim to edit files. If the audience or purpose is essential and unknown from the conversation, leave this null and ask one concise question in planning_question instead.
- planning_question: one focused question only when you cannot make a useful plan without a key detail such as the audience or goal. Otherwise null. Don't ask about optional preferences.
- quest: only if they clearly ask you to break a project into a quest; make a short title and 3-5 small, ordered, concrete steps. Do not invent deadlines. Just mentioning what they are working on is not a request to create a quest.
- done_quest_step: only if they say they finished a step in the current quest "${currentQuest?.title ?? 'none'}". Its unfinished steps are: ${currentQuest ? questSteps : 'none'}. Return the exact step text, or "step N" if they identify it by number. If they only say they finished "the next step", use the first unfinished one.
- action: only if they ask you to DO something on their computer right now: open_app (target: the app name; set incognito true only when they explicitly ask for a private window in Brave, Chrome, Edge, or Firefox), open_website (target: the site or address), web_search (target: what to search for on the web), find_file (they want one of their own files or folders on this computer; target: how they describe it, in their words, e.g. "the invoice pdf from last week"), play_pause / next_track / previous_track (music), volume_up / volume_down / mute, switch_speaker (switch audio output / speakers / headphones; target: optional device name or vague hint like "monitor", "headphones", "bluetooth", or null if they didn't name one — do NOT ask an action_question, Mimi will toggle or show a picker), switch_mic (switch microphone / input; target: optional device name/hint or null — do NOT ask an action_question), switch_audio (when they vaguely ask to change audio/sound without specifying speaker vs mic; target: optional device hint or null — do NOT ask an action_question), audio_info (they ask which speaker/mic is active or what audio devices are connected; target: "output", "input", or null), music_reaction (they ask you to dance to the music; check playback and tell them the title if available), now_playing (they ask what's playing; check Spotify, Music, or a YouTube video in a supported browser, and tell them its title if available), battery (they ask about their battery), lock_screen, screen_off, sleep (put the computer to sleep), dark_mode / light_mode / switch_theme, empty_trash, quit_app (target: the app to close), show_desktop (hide all windows), storage (what takes up disk space), disk_space (free space), online (is the internet working), memory, cpu (how busy the processor is, or why the computer is slow), os_info (what operating system/version this is), uptime (how long the computer has been running). Interpret ordinary conversational requests, not just command-like wording: e.g. "could this be a little quieter?" means volume_down; "can we get Spotify going?" means open_app Spotify; "find the thing I downloaded yesterday" means find_file. Use recent conversation only to resolve a clear reference like "open that"; never repeat an earlier request. If your latest reply asked a clarifying question about a computer action and their current message supplies the missing detail, continue that one action from the exchange; never revive a different earlier request. A question, hypothetical, or statement ABOUT an app/computer is not a command.
- action_question: if they clearly want a computer action but an essential detail is missing or ambiguous, ask ONE brief natural question (for example "which app should I open?" or "which file do you mean?"). Keep action null, don't guess a target or perform anything. Otherwise null. Use this instead of inventing an answer or claiming success.
- forget: only if they ask to forget something they told you. Known facts: ${knownFacts.length ? knownFacts.map((t) => `"${t}"`).join(', ') : 'none'}.
Everything else null or empty.`;
}

/**
 * Does this message ask her to keep something? Only used when nothing *could* be kept (her tiny brain can't fill
 * the form, or the local model isn't running), so she can say so instead of silently saving nothing.
 */
export function looksLikeKeeping(message: string): boolean {
  // "remember that/this/to…", not any "remember": "do you remember my cat?" is a question, not a request to keep.
  return /\b(remind me|reminder|remember (that|this|to)|note (that|this|down)|write (this|that|it) down|add .+ to (my )?(list|to-?dos?)|to-?do list|my name is|call me|forget (that|about))\b|\bnote:/i.test(message);
}

/**
 * Must the keep step finish before she answers? Yes when the message could ask for something she confirms: a
 * reminder, note, to-do (or one done), forgetting, your name, or one of her actions (open, search, music, volume,
 * battery). Then her reply has to know what was really saved or done. Anything else is plain chat: the reply starts
 * at once and facts ("my cat is called pixel") are kept quietly alongside (~1.3 s sooner on Cloudflare).
 * When unsure it says yes: a slower honest answer beats a fast wrong "i'll remember that".
 */
const KEEP_TYPO_VERBS = ['open', 'launch', 'close', 'quit', 'switch', 'change', 'find', 'search', 'play', 'pause', 'mute', 'lock', 'sleep', 'remind'] as const;

export function mustKeepFirst(message: string): boolean {
  const m = message.toLowerCase().replace(/[’']/g, '').replace(/[^a-z0-9 -]/g, ' ').replace(/\s+/g, ' ').trim();
  const leadWord = m.replace(/^(?:(?:hey )?mimi )?(?:please )?/, '').split(' ')[0] ?? '';
  return looksLikeKeeping(message)
    || (leadWord.length >= 3 && isCloseVerb(leadWord, KEEP_TYPO_VERBS))
    || /\b(remind|reminder|remember|note|notes|todo|to do|to-do|list|forget|done|finished|did|completed|sent|submitted|name|im called|i am called|quest|step|steps)\b/.test(m)
    || /\b(whats|what is)( currently)? playing\b|\b(what|which) (song|track|music) is (playing|this)\b|\b(what is the )?(song|track|music) title\b/.test(m)
    || /^(hi |hey |hello )?(mimi )?(im|i am) [a-z]+$/.test(m) // "hi, i'm sam"
    || /\b(open|launch|start|go to|take me|visit|search|look ?up|google|find|where|locate|files?|folders?|play|pause|resume|stop|skip|next|previous|song|music|track|volume|louder|quieter|softer|mute|audio|sound|speaker|speakers|headphone|headphones|earbud|earbuds|airpod|airpods|headset|mic|microphone|output|input|bluetooth|hear|battery|charge|charging|lock|screen|display|sleep|dark|light|theme|trash|bin|quit|close|desktop|space|storage|disk|online|internet|wi-?fi|connected|memory|ram|cpu|processor|slow|operating system|what os|what version|uptime|booted)\b/.test(m)
    || /\b(?:can|could|would) (?:you|we) (?:please )?(?:make|turn|put|bring|pull up|get|open|launch|switch|change|close|quit|find|search|play|pause|stop|show|check|tell|look up|take|move|increase|decrease|lower|raise|lock|mute)\b/.test(m)
    || /\b(?:bring|pull) up\b/.test(m)
    || /^(?:(?:hey )?mimi[:,]?\s*)?(?:please\s+)?(?:get|bring up|pull up|put on|fire up)\b/.test(m);
}

/** Only the quiet part of a form: facts (and a name, which memory.apply checks was really an introduction). */
export function quietPart(x: Extracted): Extracted {
  return { ...x, reminder: null, note: null, todo: null, done_todo: null, planning: null, planning_question: null, quest: null, done_quest_step: null, forget: null, action: null, action_question: null };
}

/** Make whatever came back safe to use: a model's JSON can miss fields or have the wrong types. */
export function normalizeKept(raw: unknown): Extracted {
  const o = (raw ?? {}) as Record<string, unknown>;
  const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, 300) : null);
  const facts = Array.isArray(o.facts)
    ? o.facts.map((f) => ({ fact: str((f as Record<string, unknown>)?.fact) ?? '', when: str((f as Record<string, unknown>)?.when) })).filter((f) => f.fact)
    : [];
  const r = o.reminder as Record<string, unknown> | null;
  const reminder = r && str(r.what) ? { what: str(r.what)!, when: str(r.when) ?? '' } : null;
  const q = o.quest as Record<string, unknown> | null;
  const steps = Array.isArray(q?.steps) ? q.steps.map((step) => str(step)?.slice(0, 180) ?? '').filter(Boolean).slice(0, 6) : [];
  const quest = q && str(q.title) && steps.length >= 2 ? { title: str(q.title)!, steps } : null;
  const p = o.planning as Record<string, unknown> | null;
  const items = (value: unknown) => Array.isArray(value)
    ? value.map((item) => str(item)?.slice(0, 180) ?? '').filter(Boolean).slice(0, 5)
    : [];
  const outline = items(p?.outline), planSteps = items(p?.steps);
  const planning = p && str(p.title) && outline.length >= 2 && planSteps.length >= 2
    ? { title: str(p.title)!, outline, steps: planSteps }
    : null;
  return {
    name: str(o.name), facts, reminder, note: str(o.note), todo: str(o.todo), done_todo: str(o.done_todo),
    planning, planning_question: str(o.planning_question)?.slice(0, 240) ?? null,
    quest, done_quest_step: str(o.done_quest_step), forget: str(o.forget),
    action: normalizeAction(o.action), // only a type from her list, with a plain target where one is needed
    action_question: (() => {
      const question = str(o.action_question)?.replace(/\s+/g, ' ').slice(0, 180) ?? null;
      return question && /\?\s*$/.test(question) ? question : null;
    })(),
  };
}

/** A direct request for a project outline or plan; a plain project mention still gets an opt-in offer. */
export function planningRequest(message: string): boolean {
  const m = message.toLowerCase().replace(/[’']/g, "'");
  const asks = /\b(?:help me|can you|could you|would you|what should|what do you think|how should|how can|let'?s|we can|maybe we can|i need|i want)\b/.test(m);
  const planning = /\b(?:plan(?:ning)?|outline|structure|organize|organise|steps?|roadmap|approach|strategy)\b/.test(m)
    || /\bwhat\b.{0,50}\b(?:include|put in|go in|content)\b/.test(m)
    || /\bbreak\b.{0,60}\bdown\b/.test(m);
  return (asks && planning) || /^(?:please )?(?:plan|outline|structure|organize|organise|break down)\b/.test(m.trim());
}

/** A change request made while a proposed plan is waiting for approval. */
export function planRevisionRequest(message: string): boolean {
  const m = message.toLowerCase();
  const change = /\b(?:revise|change|adjust|update|reorder|shorten|simplify|expand|split|combine|remove|drop|replace|move|swap|switch|rewrite)\b/.test(m);
  const target = /\b(?:plan|outline|step|task|section|point|item|title|audience|goal|focus|tone|order|it|them|these|that)\b/.test(m);
  return (change && target)
    || /\bmake\b.{0,40}\b(?:plan|outline|step|task|it|this)\b/.test(m)
    || /\bmake\b.{0,40}\b(?:smaller|shorter|simpler|clearer|more|less)\b/.test(m)
    || /\b(?:add|include|exclude|leave out|mention)\b.{0,50}\b(?:section|step|task|point|item|topic|detail|audience|example)\b/.test(m)
    || /\b(?:don't|do not|never)\s+include\b/.test(m);
}

/** A plain project statement is an invitation for Mimi to offer a quest, not consent to create one. */
export function workProject(message: string): string | null {
  const match = /^(?:i(?:'m| am)|im|we(?:'re| are)|i've been|we've been)\s+working on\s+(.+?)[.!?]*$/i.exec(message.trim());
  const title = match?.[1].trim().replace(/^["']|["']$/g, '');
  return title && title.length >= 3 ? title.slice(0, 160) : null;
}

/** An explicit request to start a tracked task; window access stays out of casual project mentions. */
export function workSessionRequest(message: string): string | null {
  const match = /^(?:okay[,.]?\s*)?(?:let(?:'|’)s|lets|let us)\s+(?:do|work on|start(?: work on)?|focus on)\s+(.+?)[.!?]*$/i.exec(message.trim());
  const target = match?.[1].trim().replace(/^["']|["']$/g, '');
  return target && target.length >= 2 ? target.slice(0, 180) : null;
}

export type QuestCommand = 'next' | 'pause' | 'resume';

/** Small direct commands for the active quest; no model guess is needed. */
export function questCommand(message: string): QuestCommand | null {
  const m = message.toLowerCase().replace(/[’']/g, '').replace(/[?!.,]/g, '').replace(/\s+/g, ' ').trim();
  if (/^(whats next|what should i do next|what is my next step|next step|show (me )?(my )?quest|how is my quest going)$/.test(m)) return 'next';
  if (/^(pause|stop|hold) (my )?(current )?(quest|mission|project)$/.test(m)) return 'pause';
  if (/^(resume|continue|restart|pick up) (my )?(current )?(quest|mission|project)$/.test(m)) return 'resume';
  return null;
}
