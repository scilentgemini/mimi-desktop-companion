import type { ChatTrainer } from '../chat-brain/chatTrainer';
import type { Engine, Reply, ReplyRequest } from './engine';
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

  async reply({ history, message, state }: ReplyRequest): Promise<Reply> {
    const messages = [
      { role: 'system', content: `${PERSONA}\n\n${stateNote(state)}` },
      ...history.slice(-HISTORY).map((t) => ({ role: t.who === 'you' ? 'user' : 'assistant', content: t.text })),
      { role: 'user', content: message },
    ];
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
