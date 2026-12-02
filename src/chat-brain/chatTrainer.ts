import * as tf from '@tensorflow/tfjs';
import { TinyTransformer } from './transformer';
import { ALPHABET, clean, type ChatSet } from './chats';
import { sampleIndex } from './sample';

export type Turn = { who: 'you' | 'mimi'; text: string };
/** One character of her reply and what happened inside while she chose it: where each layer/head looked, and how the sampled neurons fired. */
export type ReplyChar = { char: string; context: string; attention: Float32Array[][]; neurons: Float32Array[] };
/**
 * How well she knows one lesson: given your lines, how sure she is of each letter of her replies.
 * `sure` is the geometric mean of those letters' probabilities (1 = certain of every letter); it is exactly
 * e^(-loss) on just her lines, so it moves with the loss but reads as a percentage.
 */
export type LessonScore = {
  chat: string; you: string; mimi: string; turns: number; heldOut: boolean; sure: number;
  /** How each sampled neuron fired, on average, while she chose this lesson's letters: [layer × PROBE_NEURONS]. */
  neurons: Float32Array;
};

/**
 * Her chat-brain's size. 6 layers x 6 heads, width 168: ~2.1M numbers, ~2.7x the work of the first version
 * (4 x 4, width 128, 821k). Changing any of these starts her fresh: an old save no longer fits.
 */
export const CHAT_BRAIN = { context: 128, dim: 168, heads: 6, layers: 6 };

/**
 * How she's taught, the way real chatbots are: first she READS ordinary text (the Mauveine Tech notes) to learn
 * spelling, words and grammar, then she practises CHATTING. Each training row is drawn from the notes or the
 * chats; the share of notes drops when she moves on, but never to zero, so chatting can't wash out the language
 * (and she can't just memorise the chats). DROPOUT mutes a tenth of each layer's output while training.
 * Changing the recipe starts her fresh, like changing her size.
 */
export const RECIPE = { version: 2, readingSteps: 1500, readingShare: { reading: 0.8, chatting: 0.15 }, dropout: 0.1 };
export type Phase = 'reading' | 'chatting';

const index = new Map([...ALPHABET].map((c, i) => [c, i]));
const encode = (s: string) => [...s].map((c) => index.get(c) ?? index.get(' ')!);

export class ChatTrainer {
  readonly model: TinyTransformer;
  readonly alphabet = ALPHABET;
  step = 0;
  private train: Int32Array;
  private test: Int32Array;
  private reading: Int32Array | null; // the notes she reads in phase 1 (and a little in phase 2)
  private optimizer = tf.train.adam(6e-4);
  private chats: string[]; // every lesson, including ones taught from the chat
  private heldOut = new Set<string>(); // never trained on: the honest check
  /**
   * How strong a neuron-to-neuron link must be to count as "formed": a bit above the strongest link this brain
   * had before any training, measured right after it's created (so it fits whatever size the brain is).
   */
  readonly formedBar: number;
  private batchSize = 24;

  /** `reading`: ordinary text to learn the language from before (and while) she practises chatting. */
  constructor(set: ChatSet, reading?: string) {
    this.model = new TinyTransformer({ vocabSize: ALPHABET.length, ...CHAT_BRAIN, dropout: RECIPE.dropout });
    this.reading = reading ? Int32Array.from(encode(clean(reading))) : null;
    this.formedBar = 1.15 * Math.max(...this.model.wiring().map((m) => m.reduce((a, v) => Math.max(a, Math.abs(v)), 0)));
    // Hold out whole chats (every 10th) for the honest test, so she can't have seen half of one.
    const join = (cs: string[]) => Int32Array.from(encode(cs.map((c) => `${c}\n\n`).join('')));
    const test = set.chats.filter((_, i) => i % 10 === 9);
    const train = set.chats.filter((_, i) => i % 10 !== 9);
    this.chats = [...set.chats];
    if (train.length) test.forEach((c) => this.heldOut.add(c));
    this.train = join(train.length ? train : set.chats);
    this.test = test.length ? join(test) : this.train; // too few chats to hold any out: test = train
  }

  /** A chat you just taught her joins her training text right away (the next batches can pick it). */
  addChat(chat: string) {
    this.chats.push(chat);
    const more = Int32Array.from(encode(`${chat}\n\n`));
    const shared = this.test === this.train;
    const next = new Int32Array(this.train.length + more.length);
    next.set(this.train);
    next.set(more, this.train.length);
    this.train = next;
    if (shared) this.test = next;
  }

  /**
   * Score every lesson. Lessons go through in batches of 16 at the full 128 positions (one compiled GPU
   * program), and each of her letters is scored from the position just before it, so a lesson costs one
   * pass. Lessons longer than her 128-character memory are scored on their first 128 characters.
   */
  scoreLessons(): LessonScore[] {
    const C = this.context, V = ALPHABET.length, B = 16;
    const scores: LessonScore[] = [];
    for (let start = 0; start < this.chats.length; start += B) {
      const group = this.chats.slice(start, start + B);
      const texts = group.map((c) => `${c}\n`.slice(0, C)); // the final newline = she knows when to stop
      const rows = texts.map((t) => {
        const ids = encode(t);
        return [...ids, ...new Array(C - ids.length).fill(0)];
      });
      while (rows.length < B) rows.push(new Array(C).fill(0));
      const input = tf.tensor2d(rows, [B, C], 'int32');
      const { logp, fired } = this.model.inspect(input);
      input.dispose();
      const F = fired.length / (B * C); // sampled neurons per position
      group.forEach((chat, b) => {
        const text = texts[b];
        let sum = 0, n = 0, offset = 0;
        const neurons = new Float32Array(F);
        for (const line of text.split('\n')) {
          if (line.startsWith('mimi: ')) {
            // her letters: from the first one after "mimi: " up to the newline that ends her turn
            for (let j = offset + 6; j <= offset + line.length && j < text.length; j++) {
              sum += logp[(b * C + j - 1) * V + rows[b][j]];
              for (let k = 0; k < F; k++) neurons[k] += fired[(b * C + j - 1) * F + k]; // the state that chose letter j
              n++;
            }
          }
          offset += line.length + 1;
        }
        if (n) neurons.forEach((v, k) => (neurons[k] = v / n));
        const lines = chat.split('\n');
        scores.push({
          chat,
          you: lines.find((l) => l.startsWith('you: '))?.slice(5) ?? '',
          mimi: lines.find((l) => l.startsWith('mimi: '))?.slice(6) ?? '',
          turns: lines.filter((l) => l.startsWith('mimi: ')).length,
          heldOut: this.heldOut.has(chat),
          sure: n ? Math.exp(sum / n) : 0,
          neurons,
        });
      });
    }
    return scores;
  }

  /** Phase 1 (reading) for the first RECIPE.readingSteps steps, if she has notes to read; then chatting. */
  get phase(): Phase {
    return this.reading && this.step < RECIPE.readingSteps ? 'reading' : 'chatting';
  }

  get readingChars() {
    return this.reading?.length ?? 0;
  }

  /** False until there are 10+ chats: then every 10th is held out, otherwise "test" is just the training chats. */
  get hasTestSet() {
    return this.test !== this.train;
  }

  get context() {
    return this.model.cfg.context;
  }

  /**
   * Random windows; they wrap around the end, so even a short file gives full 128-char windows. Training rows
   * come from the notes with this phase's reading share, otherwise from the chats; the test is always chats.
   */
  private batch(validation: boolean): [tf.Tensor2D, tf.Tensor2D] {
    const T = this.context, B = this.batchSize;
    const share = this.reading && !validation ? RECIPE.readingShare[this.phase] : 0;
    const xs = new Int32Array(B * T), ys = new Int32Array(B * T);
    for (let b = 0; b < B; b++) {
      const data = Math.random() < share ? this.reading! : validation ? this.test : this.train;
      const start = Math.floor(Math.random() * data.length);
      for (let t = 0; t < T; t++) {
        xs[b * T + t] = data[(start + t) % data.length];
        ys[b * T + t] = data[(start + t + 1) % data.length];
      }
    }
    return [tf.tensor2d(xs, [B, T], 'int32'), tf.tensor2d(ys, [B, T], 'int32')];
  }

  /** One gradient step; returns its loss. */
  trainStep(): number {
    const [x, y] = this.batch(false);
    const l = this.optimizer.minimize(() => this.model.loss(x, y, true), true) as tf.Scalar; // with dropout
    const loss = l.dataSync()[0];
    tf.dispose([x, y, l]);
    this.step++;
    return loss;
  }

  validationLoss(batches = 1): number {
    let sum = 0;
    for (let i = 0; i < batches; i++) {
      const [x, y] = this.batch(true);
      const l = this.model.loss(x, y);
      sum += l.dataSync()[0];
      tf.dispose([x, y, l]);
    }
    return sum / batches;
  }

  /**
   * Her reply to `message`, one character at a time, stopping at the end of her line. The prompt is the chat
   * so far in the training format, ending in "mimi:", so the most likely continuation is her turn.
   * Older turns fall off the front once they no longer fit in her 128-character memory.
   */
  *reply(history: Turn[], message: string, temperature: number, maxChars = 160): Generator<ReplyChar, void> {
    const lines = [...history, { who: 'you' as const, text: message }].map((t) => `${t.who}: ${clean(t.text)}`);
    let text = `${lines.join('\n')}\nmimi:`;
    for (let i = 0; i < maxChars; i++) {
      const context = text.slice(-this.context);
      const { probs, attention, neurons } = this.model.peek(encode(context));
      const char = ALPHABET[sampleIndex(probs, temperature)];
      if (char === '\n') return; // her turn is over
      text += char;
      yield { char, context, attention, neurons };
    }
  }

  // For loading her saved brain (see memory.ts).
  get shape() {
    const { context, dim, heads, layers } = this.model.cfg;
    return { context, dim, heads, layers, recipe: RECIPE.version }; // a brain from another recipe starts her fresh
  }
  getWeights() {
    return this.model.getWeights();
  }
  setWeights(w: Record<string, Float32Array>) {
    this.model.setWeights(w);
  }

  dispose() {
    this.model.dispose();
    this.optimizer.dispose();
  }
}
