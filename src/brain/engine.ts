import type { Mood } from './mood';
import type { Drives } from './drives';
import type { Extracted, Quest } from './memory';

// Her language engine, swappable (see docs/ARCHITECTURE.md). Whatever answers (her own tiny chat-brain, a local
// model through Ollama, or a hosted model through an API), the rest of Mimi only sees this
// interface: a conversation and how she feels go in, words and body actions come out. Who she *is* (persona.ts),
// her mood and her memory stay in this codebase, whichever engine is plugged in.

export type Turn = { who: 'you' | 'mimi'; text: string };

/** What she's like right now, so the engine can sound like it (a sleepy Mimi at 1 a.m. sounds sleepy). */
export type InnerState = {
  mood: Mood;
  moodWord: string; // 'cheerful', 'sleepy', 'grumpy'…
  asleep: boolean;
  drives?: Drives;
  doing?: string; // 'exploring', 'resting'…
  youBusy: boolean; // you've been typing steadily
  /** Which app they're in, as a sentence (apps.ts appNote), only if they've allowed her to notice. */
  app?: string;
  /** For a while after a message about hurting themselves (care.ts): gentle, no jokes or games. */
  gentle?: boolean;
  /** Stay put is on (or quiet): she can gesture but not move, so she shouldn't offer to. */
  stayPut?: boolean;
  now: Date;
};

/** Things her body can do as part of an answer. Only real clips and moves: an engine can't invent new ones. */
export type BodyAct =
  | { clip: 'wave' | 'hop' | 'nod' | 'ear_wiggle' | 'look_around' | 'think' }
  | { express: 'happy' | 'wide' }
  | { move: 'come_closer' | 'give_space' | 'explore' };

export type Reply = { text: string; acts: BodyAct[]; engine: string; streamed?: boolean }; // streamed: already shown as it arrived

export type ReplyRequest = {
  history: Turn[];
  message: string;
  state: InnerState;
  /** What she remembers about her friend (Memory.promptNote()). */
  memory?: string;
  /** What she just kept from this message ("you set a reminder for 3:00 pm today: …"), so she confirms truthfully. */
  kept?: string[];
  /** Called with the text so far, for engines that produce it letter by letter (her own tiny brain). */
  onText?: (soFar: string) => void;
  signal?: AbortSignal;
};

/** Starting a conversation herself: what about, plus the same context as a reply. */
export type OpenerRequest = { topic: string; state: InnerState; memory?: string; history: Turn[] };

export interface Engine {
  readonly name: string;
  /** True when this engine produces text gradually through onText (the body doesn't need to type it out). */
  readonly streams: boolean;
  reply(req: ReplyRequest): Promise<Reply>;
  /** "Anything worth keeping in this message?" Engines that can't (her tiny brain) leave it out: nothing is kept. */
  keep?(message: string, openTodos: string[], knownFacts: string[], currentQuest?: Quest | null, history?: Turn[]): Promise<Extracted | null>;
  /** Say something first. Engines that can't leave it out (the body then uses a fixed line). */
  opener?(req: OpenerRequest): Promise<Reply>;
}
