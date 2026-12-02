import type { Extracted } from './memory';
import { ACTION_TYPES, normalizeAction } from './actions';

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
    forget: { type: ['string', 'null'] },
    action: {
      type: ['object', 'null'],
      properties: { type: { type: 'string', enum: [...ACTION_TYPES] }, target: { type: ['string', 'null'] } },
      required: ['type', 'target'],
    },
  },
  required: ['name', 'facts', 'reminder', 'note', 'todo', 'done_todo', 'forget', 'action'],
} as const;

/** The instructions for the form. `openTodos` lets it recognise "done!" about one of them. */
export function keepPrompt(openTodos: string[], knownFacts: string[]): string {
  return `You read one message from a person to their desktop companion and fill in what should be kept. Be strict: only fill a field when the message clearly asks for it or clearly states it.
- name: their name, if they say it.
- facts: things about them or their life worth remembering later (plans, likes, people, events, feelings about something), as short third-person facts ("has a big deadline"), with "when" in their words if a time is given, else null. Not greetings, questions or small talk.
- reminder: only if they ask to be reminded. "when" exactly in their words ("at 3pm", "in 20 minutes").
- note: only if they ask to note or write something down.
- todo: only if they ask to add a task to their list.
- done_todo: only if they say they finished one of their open to-dos: ${openTodos.length ? openTodos.map((t) => `"${t}"`).join(', ') : 'none'}.
- action: only if they ask you to DO something on their computer right now: open_app (target: the app name), open_website (target: the site or address), web_search (target: what to search for), play_pause / next_track / previous_track (music), volume_up / volume_down / mute, battery (they ask about their battery). Talking ABOUT an app, a website or music is not a command; questions about you are not commands.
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

/** Make whatever came back safe to use: a model's JSON can miss fields or have the wrong types. */
export function normalizeKept(raw: unknown): Extracted {
  const o = (raw ?? {}) as Record<string, unknown>;
  const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, 300) : null);
  const facts = Array.isArray(o.facts)
    ? o.facts.map((f) => ({ fact: str((f as Record<string, unknown>)?.fact) ?? '', when: str((f as Record<string, unknown>)?.when) })).filter((f) => f.fact)
    : [];
  const r = o.reminder as Record<string, unknown> | null;
  const reminder = r && str(r.what) ? { what: str(r.what)!, when: str(r.when) ?? '' } : null;
  return {
    name: str(o.name), facts, reminder, note: str(o.note), todo: str(o.todo), done_todo: str(o.done_todo), forget: str(o.forget),
    action: normalizeAction(o.action), // only a type from her list, with a plain target where one is needed
  };
}
