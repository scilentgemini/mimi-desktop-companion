import type { ChatTrainer } from '../chat-brain/chatTrainer';
import type { Engine, OpenerRequest, Reply, ReplyRequest } from './engine';
import { KEEP_SCHEMA, keepPrompt, normalizeKept } from './keeper';
import type { Extracted } from './memory';
import { ACT_TOOL, PERSONA, stateNote, tidy, toActs } from './persona';

// The engines Mimi can think with. Each one is small: the persona, state and act tool are shared (persona.ts).

const HISTORY = 8; // turns of the conversation an engine sees

/**
 * A local model served by Ollama (https://ollama.com) on this computer. Free, private, works offline.
 * `send` is how the body reaches Ollama: the desktop goes through Electron's main process (no browser CORS rules,
 * and the page never talks to the network itself); a plain browser could pass `fetch` to localhost instead.
 */
export class OllamaEngine implements Engine {
  readonly streams = false;
  readonly name = 'local model';
  private model: () => string;
  private send: (body: object) => Promise<OllamaChatResponse>;
  private temperature: () => number;

  /** `model` and `temperature` are read on every message, so changing them in settings applies at once. */
  constructor(model: () => string, send: (body: object) => Promise<OllamaChatResponse>, temperature: () => number = () => 0.7) {
    this.model = model;
    this.send = send;
    this.temperature = temperature;
  }

  async reply({ history, message, state, memory, kept }: ReplyRequest): Promise<Reply> {
    const justKept = kept?.length
      ? `\n\nFrom this message, just now: ${kept.join('; ')}. Mention it briefly and naturally in your reply.`
      : '\n\nNothing was saved from this message, so don\'t promise to remember, note or remind anything.';
    return this.chat([
      { role: 'system', content: `${PERSONA}\n\n${stateNote(state)}${memory ? `\n\n${memory}` : ''}${justKept}` },
      ...history.slice(-HISTORY).map((t) => ({ role: t.who === 'you' ? 'user' : 'assistant', content: t.text })),
      { role: 'user', content: message },
    ]);
  }

  /** She speaks first: same persona and memory, and an instruction instead of a message. */
  async opener({ topic, state, memory, history }: OpenerRequest): Promise<Reply> {
    return this.chat([
      { role: 'system', content: `${PERSONA}\n\n${stateNote(state)}${memory ? `\n\n${memory}` : ''}` },
      ...history.slice(-HISTORY).map((t) => ({ role: t.who === 'you' ? 'user' : 'assistant', content: t.text })),
      { role: 'user', content: `(Your friend is at the computer but hasn't said anything. You start a little conversation: ${topic}. One short friendly line, ideally a question. Don't greet them like you just met.)` },
    ]);
  }

  async keep(message: string, openTodos: string[], knownFacts: string[]): Promise<Extracted | null> {
    const r = await this.send({
      model: this.model(),
      messages: [{ role: 'system', content: keepPrompt(openTodos, knownFacts.slice(-30)) }, { role: 'user', content: message }],
      format: KEEP_SCHEMA, // the model must answer with exactly this JSON form
      think: false,
      keep_alive: '30m',
      options: { temperature: 0, num_predict: 250 }, // the same message should always give the same form
    });
    if (r.error) throw new Error(r.error);
    try {
      return normalizeKept(JSON.parse(r.message?.content ?? 'null'));
    } catch {
      return null; // unreadable form: keep nothing rather than something wrong
    }
  }

  private async chat(messages: { role: string; content: string }[]): Promise<Reply> {
    const r = await this.send({
      model: this.model(),
      messages,
      tools: [{ type: 'function', function: ACT_TOOL }],
      think: false, // her replies are short; thinking roughly doubled the wait for no visible gain
      keep_alive: '30m', // stay loaded between messages: the first reply after a cold start takes ~2–3 s
      // She only ever shows two sentences (tidy() trims the rest), so let the model stop early: ~100 tokens is
      // plenty for two short sentences and saves the time it would spend writing paragraphs nobody sees.
      options: { temperature: this.temperature(), num_predict: 100 },
    });
    if (r.error) throw new Error(r.error);
    const { text, acts } = tidy(r.message?.content ?? '');
    for (const call of r.message?.tool_calls ?? []) if (call.function?.name === 'act') acts.push(...toActs(call.function.arguments));
    return { text: text || (acts.length ? '' : '…'), acts, engine: this.name };
  }
}
export type OllamaChatResponse = {
  message?: { content?: string; tool_calls?: { function?: { name?: string; arguments?: unknown } }[] };
  error?: string;
};

/** Her own chat-brain from Lab 02: always there, even offline, and entirely hers. Streams letter by letter. */
export class TinyEngine implements Engine {
  readonly streams = true;
  readonly name = 'her own little brain';
  private brain: () => ChatTrainer | null;
  private temperature: () => number;
  private frame: () => Promise<void>;

  constructor(brain: () => ChatTrainer | null, temperature: () => number, frame: () => Promise<void>) {
    this.brain = brain;
    this.temperature = temperature;
    this.frame = frame;
  }

  async reply({ history, message, onText, signal }: ReplyRequest): Promise<Reply> {
    const t = this.brain();
    if (!t) throw new Error('her chat-brain is still waking up');
    let text = '', last = performance.now();
    for (const c of t.reply(history.slice(-HISTORY), message, this.temperature())) {
      text += c.char;
      if (signal?.aborted) break;
      if (performance.now() - last < 30) continue; // type as many letters as fit in a frame, then let her draw
      onText?.(text);
      await this.frame();
      last = performance.now();
    }
    return { text: text.trim() || '…', acts: [], engine: this.name };
  }
}
