// Loading Mimi's trained chat-brain. Load-only: she trains in her lab (the separate `mimi` project), and her best
// brain is copied here as public/brain/mimi-chat.json (`npm run brain:import`, see README). The desktop never
// writes it back: answering doesn't change her weights.

const FORMAT = 'mimi-brain/1';
const fileUrl = (name: string) => `${import.meta.env.BASE_URL}brain/${name === 'mimi' ? 'mimi' : `mimi-${name}`}.json`;

/** Anything with learned numbers that can be loaded: her chat-brain's trainer. */
export type Saveable = {
  step: number;
  alphabet: string;
  shape: Record<string, number>; // model sizes; a save only loads into a model of the same shape
  getWeights(): Record<string, Float32Array>;
  setWeights(w: Record<string, Float32Array>): void;
};

export type SavedBrain = {
  format: typeof FORMAT;
  alphabet: string; // a brain only makes sense with the exact characters it learned
  shape: Record<string, number>;
  step: number;
  testLoss: number;
  savedAt: string;
  weights: Record<string, string>; // base64 of the raw numbers: float32, or float16 when `half`
  half?: boolean; // stored at half precision (2 bytes a number)
  metric?: string;
  knows?: number;
};
export type BrainInfo = { step: number; testLoss: number; savedAt: string; metric?: string; knows?: number };

function fromHalf(h: Uint16Array): Float32Array {
  return Float32Array.from(h, (v) => {
    const s = v & 0x8000 ? -1 : 1, e = (v >> 10) & 31, m = v & 1023;
    if (e === 0) return s * 2 ** -14 * (m / 1024);
    if (e === 31) return s * Infinity;
    return s * 2 ** (e - 15) * (1 + m / 1024);
  });
}

function fromBase64(s: string, half = false): Float32Array {
  const bin = atob(s);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return half ? fromHalf(new Uint16Array(bytes.buffer)) : new Float32Array(bytes.buffer);
}

/** Same alphabet and same model shape? A brain from an older corpus or model would be nonsense. */
function fits(t: Saveable, b: SavedBrain): boolean {
  if (b?.format !== FORMAT || b.alphabet !== t.alphabet || !b.shape) return false;
  const want = Object.entries(t.shape);
  return want.length === Object.keys(b.shape).length && want.every(([k, v]) => b.shape[k] === v);
}

/** Load her saved brain into the trainer. Returns what was loaded, or null (missing, or from another model shape). */
export async function loadBest(t: Saveable, name = 'chat'): Promise<BrainInfo | null> {
  try {
    const r = await fetch(fileUrl(name), { cache: 'no-store' });
    if (!r.ok) return null;
    const b: SavedBrain = await r.json();
    if (!fits(t, b)) return null;
    t.setWeights(Object.fromEntries(Object.entries(b.weights).map(([k, v]) => [k, fromBase64(v, b.half)])));
    t.step = b.step;
    return { step: b.step, testLoss: b.testLoss, savedAt: b.savedAt, metric: b.metric, knows: b.knows };
  } catch {
    return null; // damaged or unreadable: she answers with an untrained brain until a good one is imported
  }
}
