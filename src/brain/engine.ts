import type { Mood } from './mood';
import type { Drives } from './drives';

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
  now: Date;
};

/** Things her body can do as part of an answer. Only real clips and moves: an engine can't invent new ones. */
export type BodyAct =
  | { clip: 'wave' | 'hop' | 'nod' | 'ear_wiggle' | 'look_around' | 'think' }
  | { express: 'happy' | 'wide' }
  | { move: 'come_closer' | 'give_space' | 'explore' };

export type Reply = { text: string; acts: BodyAct[]; engine: string };

export type ReplyRequest = {
  history: Turn[];
  message: string;
  state: InnerState;
  /** Called with the text so far, for engines that produce it letter by letter (her own tiny brain). */
  onText?: (soFar: string) => void;
  signal?: AbortSignal;
};

export interface Engine {
  readonly name: string;
  /** True when this engine produces text gradually through onText (the body doesn't need to type it out). */
  readonly streams: boolean;
  reply(req: ReplyRequest): Promise<Reply>;
}
