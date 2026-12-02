import * as tf from '@tensorflow/tfjs';

// Mimi's "ears": a second tiny neural network that sorts a message into a kind (greeting, thanks, question…).
// The letter-model in src/lab guesses the next character; it has no idea what a greeting is. This one does
// nothing but that, and it learns from the example phrases in intents.json every time the page loads.

export type Reaction = { clip?: string; express?: 'happy' | 'wide' | null; ms?: number };
export type IntentFile = { threshold: number; intents: Record<string, { reaction: Reaction; examples: string[] }> };
export type Heard = { intent: string; confidence: number; sure: boolean; reaction: Reaction; scores: { intent: string; p: number }[] };

const BUCKETS = 1024; // feature slots; collisions are rare enough at this size
const COPIES = 6; // noisy copies of each example (typos, "!", her name) so she copes with real typing

/** Lowercase, keep letters/digits/?!', squash "heyyyy" to "heyy" so stretched words look like their plain form. */
export function normalise(text: string): string {
  return text
    .toLowerCase()
    .replace(/[’‘]/g, "'")
    .replace(/[^a-z0-9?!' ]+/g, ' ')
    .replace(/(.)\1{2,}/g, '$1$1')
    .replace(/\s+/g, ' ')
    .trim();
}

// FNV-1a: turns any string into a number, so "hel" always lands in the same slot.
function hash(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193);
  return (h >>> 0) % BUCKETS;
}

/**
 * Text → 1024 numbers. Each slot counts how often a short piece appears: single letters, pairs, triples
 * ("hel", "ell", "llo") and whole words. Pieces survive typos ("helo" still has "hel"), which is why she
 * recognises phrasings nobody wrote down.
 */
export function features(text: string): Float32Array {
  const v = new Float32Array(BUCKETS);
  const s = ` ${normalise(text)} `;
  for (let n = 1; n <= 3; n++) for (let i = 0; i + n <= s.length; i++) v[hash(`${n}:${s.slice(i, i + n)}`)]++;
  for (const w of s.trim().split(' ')) if (w) v[hash(`w:${w}`)] += 2;
  const len = Math.hypot(...v) || 1; // same scale for short and long messages
  return v.map((x) => x / len);
}

function noisy(text: string): string {
  const r = Math.random();
  const i = Math.floor(Math.random() * text.length);
  if (r < 0.25 && text.length > 3) return text.slice(0, i) + text.slice(i + 1); // dropped letter
  if (r < 0.5) return text.slice(0, i) + text[i] + text.slice(i); // doubled letter
  if (r < 0.7) return `${text}!`;
  if (r < 0.85) return `${text} mimi`;
  return text;
}

export class IntentClassifier {
  private model: tf.Sequential;
  private names: string[];
  private file: IntentFile;

  private constructor(model: tf.Sequential, names: string[], file: IntentFile) {
    this.model = model;
    this.names = names;
    this.file = file;
  }

  /** Train on the example phrases (about a second); `onProgress` reports 0..1. */
  static async learn(file: IntentFile, onProgress?: (done: number) => void): Promise<IntentClassifier> {
    const names = Object.keys(file.intents);
    const xs: Float32Array[] = [];
    const ys: number[] = [];
    names.forEach((name, label) => {
      for (const ex of file.intents[name].examples) {
        xs.push(features(ex));
        ys.push(label);
        for (let c = 0; c < COPIES; c++) {
          xs.push(features(noisy(ex)));
          ys.push(label);
        }
      }
    });

    // 1024 features → 32 hidden neurons → one score per intent. Same shape of idea as the letter-model.
    const model = tf.sequential({
      layers: [
        tf.layers.dense({ inputShape: [BUCKETS], units: 32, activation: 'relu' }),
        tf.layers.dropout({ rate: 0.2 }), // randomly mute neurons while training: less memorising
        tf.layers.dense({ units: names.length }), // raw scores; softmax turns them into odds
      ],
    });

    // Our own loop instead of model.fit: fit waits a frame per batch, which crawls while the letter-model trains.
    const x = tf.tensor2d(xs.map((r) => [...r]));
    const y = tf.oneHot(tf.tensor1d(ys, 'int32'), names.length);
    const optimizer = tf.train.adam(0.01);
    const steps = 120;
    for (let s = 1; s <= steps; s++) {
      optimizer.minimize(() => tf.losses.softmaxCrossEntropy(y, model.apply(x, { training: true }) as tf.Tensor) as tf.Scalar);
      if (s % 20 === 0) {
        onProgress?.(s / steps);
        await tf.nextFrame();
      }
    }
    tf.dispose([x, y]);
    optimizer.dispose();
    return new IntentClassifier(model, names, file);
  }

  /** What kind of message is this? Below the threshold she isn't sure and treats it as "other". */
  hear(text: string): Heard {
    const probs = tf.tidy(() => tf.softmax(this.model.predict(tf.tensor2d([[...features(text)]])) as tf.Tensor).dataSync());
    const scores = this.names.map((intent, i) => ({ intent, p: probs[i] })).sort((a, b) => b.p - a.p);
    const top = scores[0];
    const sure = top.p >= this.file.threshold;
    const intent = sure ? top.intent : 'other';
    return { intent, confidence: top.p, sure, reaction: this.file.intents[intent]?.reaction ?? {}, scores };
  }

  dispose() {
    this.model.dispose();
  }
}
