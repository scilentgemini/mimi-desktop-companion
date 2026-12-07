import type { ChatTrainer } from '../chat-brain/chatTrainer';
import type { Engine, OpenerRequest, Reply, ReplyRequest, Turn } from './engine';
import { KEEP_SCHEMA, keepPrompt, normalizeKept } from './keeper';
import type { Extracted, Quest } from './memory';
import { ACT_TOOL, PERSONA, stateNote, tidy, tidyLive, toActs } from './persona';

// The engines Mimi can think with. Each one is small: the persona, state and act tool are shared (persona.ts).

const HISTORY = 8; // turns of the conversation an engine sees

type Message = { role: string; content: string };
const past = (history: ReplyRequest['history']): Message[] =>
  history.slice(-HISTORY).map((t) => ({ role: t.who === 'you' ? 'user' : 'assistant', content: t.text }));

/** What every model engine sees for a reply: persona, her state, her memory, what was just kept, the chat. */
function replyMessages({ history, message, state, memory, kept }: ReplyRequest): Message[] {
  const justKept = kept?.length
    ? `\n\nFrom this message, just now: ${kept.join('; ')}. Mention it briefly and naturally in your reply.`
    : '\n\nNothing was saved from this message, so don\'t promise to remember, note or remind anything.';
  return [
    { role: 'system', content: `${PERSONA}\n\n${stateNote(state)}${memory ? `\n\n${memory}` : ''}${justKept}` },
    ...past(history),
    { role: 'user', content: message },
  ];
}

/** She speaks first: same persona and memory, and an instruction instead of a message. */
function openerMessages({ topic, state, memory, history }: OpenerRequest): Message[] {
  return [
    { role: 'system', content: `${PERSONA}\n\n${stateNote(state)}${memory ? `\n\n${memory}` : ''}` },
    ...past(history),
    { role: 'user', content: `(Your friend is at the computer but hasn't said anything. You start a little conversation: ${topic}. One short friendly line, ideally a question. Don't greet them like you just met.)` },
  ];
}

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

  async reply(req: ReplyRequest): Promise<Reply> {
    return this.chat(replyMessages(req));
  }

  /** She speaks first: same persona and memory, and an instruction instead of a message. */
  async opener(req: OpenerRequest): Promise<Reply> {
    return this.chat(openerMessages(req));
  }

  async keep(message: string, openTodos: string[], knownFacts: string[], currentQuest?: Quest | null, history?: Turn[]): Promise<Extracted | null> {
    const r = await this.send({
      model: this.model(),
      messages: [
        { role: 'system', content: keepPrompt(openTodos, knownFacts.slice(-30), currentQuest) },
        ...(history ? past(history) : []),
        { role: 'user', content: message },
      ],
      format: KEEP_SCHEMA, // the model must answer with exactly this JSON form
      think: false,
      keep_alive: '30m',
      options: { temperature: 0, num_predict: 450 }, // the same message should always give the same form
    });
    if (r.error) throw new Error(r.error);
    try {
      return normalizeKept(JSON.parse(r.message?.content ?? 'null'));
    } catch {
      return null; // unreadable form: keep nothing rather than something wrong
    }
  }

  private async chat(messages: Message[]): Promise<Reply> {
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

/**
 * A bigger model on Cloudflare Workers AI, with your own account and key (saved by the desktop's main process,
 * which makes the call: the page never sees the key). Runs anywhere with internet, no download, no GPU, but your
 * chats and what she remembers about you leave this computer. Same persona, act tool and keeping form as Ollama;
 * only the request shape differs (Workers AI takes flat tools and `response_format` instead of `format`).
 */
export class CloudflareEngine implements Engine {
  readonly streams = false;
  readonly name = 'Cloudflare';
  private send: (input: object) => Promise<unknown>;
  private stream?: (input: object, onText: (soFar: string) => void) => Promise<string>;
  private temperature: () => number;

  /** `stream` (optional) shows her reply as it arrives; without it she answers all at once. */
  constructor(send: (input: object) => Promise<unknown>, temperature: () => number = () => 0.7,
    stream?: (input: object, onText: (soFar: string) => void) => Promise<string>) {
    this.send = send;
    this.temperature = temperature;
    this.stream = stream;
  }

  async reply(req: ReplyRequest): Promise<Reply> {
    if (!this.stream) return this.chat(replyMessages(req));
    // Streamed: her words appear while the model writes (~1 s to the first word instead of 3–9 s for the whole).
    const full = await this.stream(this.body(replyMessages(req)), (soFar) => {
      const live = tidyLive(soFar);
      if (live && !req.signal?.aborted) req.onText?.(live);
    });
    const { text, acts } = tidy(full);
    return { text: text || (acts.length ? '' : '…'), acts, engine: this.name, streamed: true };
  }

  async opener(req: OpenerRequest): Promise<Reply> {
    return this.chat(openerMessages(req));
  }

  async keep(message: string, openTodos: string[], knownFacts: string[], currentQuest?: Quest | null, history?: Turn[]): Promise<Extracted | null> {
    let r: CloudflareResult;
    try {
      r = (await this.send({
        messages: [
          { role: 'system', content: keepPrompt(openTodos, knownFacts.slice(-30), currentQuest) },
          ...(history ? past(history) : []),
          { role: 'user', content: message },
        ],
        response_format: { type: 'json_schema', json_schema: KEEP_SCHEMA }, // JSON mode: exactly this form
        temperature: 0,
        max_tokens: 450,
      })) as CloudflareResult;
    } catch (e) {
      if (/JSON Mode couldn't be met/i.test(String(e))) return null; // it couldn't fill the form: keep nothing
      throw e; // no key, no internet, refused token: the caller says nothing was saved
    }
    try {
      const answer = answerText(r);
      const form = typeof answer === 'string' ? JSON.parse(answer) : answer;
      return normalizeKept(form ?? null);
    } catch {
      return null;
    }
  }

  private async chat(messages: Message[]): Promise<Reply> {
    // No act tool here: given one, this model answered with only a gesture and no words (3 of 4 tries). Instead
    // she writes a gesture as "*wave*", which tidy() turns into the real move and removes from her words.
    const r = (await this.send(this.body(messages))) as CloudflareResult;
    const answer = answerText(r);
    const { text, acts } = tidy(typeof answer === 'string' ? answer : '');
    return { text: text || (acts.length ? '' : '…'), acts, engine: this.name };
  }
  /** A reply request: her persona with "*wave*"-style gestures, short answers. */
  private body(messages: Message[]): object {
    const [system, ...rest] = messages;
    return {
      messages: [{ ...system, content: inlineGestures(system.content) }, ...rest],
      temperature: this.temperature(),
      max_tokens: 120, // two short sentences (tidy() trims the rest); output tokens are the expensive part
    };
  }
}
/** The persona, with its act-tool lines swapped for "*wave*"-style gestures (only her clips; tidy() knows them). */
function inlineGestures(persona: string): string {
  const how = 'add one at the very end in asterisks: *wave*, *hop*, *nod*, *ear_wiggle*, *look_around* or *think*';
  const moves = 'to come closer, give your friend some space or go exploring, end with *come_closer*, *give_space* or *explore* instead';
  return persona
    .replace('- no emoji and no *actions* in the text: when a gesture fits, use the act tool instead', `- no emoji; when a gesture fits, ${how}`)
    .replace(/You have a body\.[^\n]*call the act tool\./, `You have a body. To wave, hop, nod, wiggle your ears, look around or think, ${how}; ${moves}.`);
}
type CloudflareResult = { response?: unknown; choices?: { message?: { content?: unknown } }[] } | null;
/** Workers AI answers in its own shape (`response`) and, for some models, OpenAI's too (`choices`): take either. */
function answerText(r: CloudflareResult): unknown {
  return r?.response ?? r?.choices?.[0]?.message?.content ?? '';
}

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
