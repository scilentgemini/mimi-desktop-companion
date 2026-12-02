import * as tf from '@tensorflow/tfjs';

// A tiny GPT-style transformer, written out by hand (no tf.layers) so every piece is visible.
//
// Lab 01's brain glued its 16 characters into one long list and pushed it through one layer: every position
// was handled the same way, and it could not look further back. A transformer instead lets every character
// *ask the earlier characters what they mean* (attention), layer after layer. That's what lets it notice
// "this is a question, and the reply has to start with mimi:" from 100 characters away.
//
// One layer =
//   attention: each position makes a query ("what am I looking for?"), every position a key ("what do I
//              contain?") and a value ("what I'll pass on"). Query·key = how much to look; softmax turns that
//              into weights; the output is the weighted mix of values. 4 heads do this in parallel, each
//              free to look for something different.
//   feed-forward: a small 2-layer network applied to each position on its own ("think about what you saw").
// Both are added back onto the running signal (residual), with layer-norm in front to keep numbers tame.

export type TransformerConfig = { vocabSize: number; context: number; dim: number; heads: number; layers: number; dropout?: number };

type Block = Record<'ln1g' | 'ln1b' | 'wq' | 'wk' | 'wv' | 'wo' | 'ln2g' | 'ln2b' | 'w1' | 'b1' | 'w2' | 'b2', tf.Variable>;
/** Inside one forward pass, for the views: attention weights and how the feed-forward neurons fired. */
type Trace = { attention: tf.Tensor4D[]; neurons: tf.Tensor[] };
/**
 * How strongly each sampled neuron drives each sampled neuron in the next layer: [layer pair][from × to], row-major.
 * A neuron writes into the stream through w2, the next layer reads it through w1, so the direct path is w2 · w1
 * (ignoring the layer-norm and attention in between: it's the link itself, not everything around it).
 */
export type Wiring = Float32Array[];

// The neuron sky can't draw all 2,048 neurons, so it shows a fixed, evenly spread sample: 32 of the 512 per layer.
export const PROBE_NEURONS = 32;

export class TinyTransformer {
  readonly cfg: TransformerConfig;
  private vars = new Map<string, tf.Variable>(); // every learned number, by name (for saving)
  private blocks: Block[] = [];
  private mask: tf.Tensor2D; // stops a position from peeking at the future
  private probeNeurons: tf.Tensor1D;

  constructor(cfg: TransformerConfig) {
    this.cfg = cfg;
    const { vocabSize: V, context: T, dim: D, layers } = cfg;
    const w = (name: string, shape: number[], std = 0.02) => this.add(name, tf.randomNormal(shape, 0, std));
    const ones = (name: string, n: number) => this.add(name, tf.ones([n]));
    const zeros = (name: string, n: number) => this.add(name, tf.zeros([n]));
    w('tok', [V, D]); // what each character means
    w('pos', [T, D]); // what each position means ("I'm 3rd from the end")
    const outStd = 0.02 / Math.sqrt(2 * layers); // GPT-2 trick: smaller writes into the residual, steadier start
    for (let l = 0; l < layers; l++) {
      const p = `l${l}.`;
      this.blocks.push({
        ln1g: ones(`${p}ln1g`, D), ln1b: zeros(`${p}ln1b`, D),
        wq: w(`${p}wq`, [D, D]), wk: w(`${p}wk`, [D, D]), wv: w(`${p}wv`, [D, D]), wo: w(`${p}wo`, [D, D], outStd),
        ln2g: ones(`${p}ln2g`, D), ln2b: zeros(`${p}ln2b`, D),
        w1: w(`${p}w1`, [D, 4 * D]), b1: zeros(`${p}b1`, 4 * D), w2: w(`${p}w2`, [4 * D, D], outStd), b2: zeros(`${p}b2`, D),
      });
    }
    ones('lnfg', D);
    zeros('lnfb', D);
    w('head', [D, V]); // back from meaning to "which character next"
    // -1e4 (not -infinity) above the diagonal: after softmax those weights are 0, and it is safe on GPUs that use 16-bit floats.
    this.mask = tf.tidy(() => tf.linalg.bandPart(tf.ones([T, T]), -1, 0).sub(1).mul(1e4) as tf.Tensor2D);
    const spread = (n: number, of: number) => Array.from({ length: n }, (_, i) => Math.floor(((i + 0.5) * of) / n));
    this.probeNeurons = tf.tensor1d(spread(PROBE_NEURONS, 4 * D), 'int32');
  }

  private add(name: string, t: tf.Tensor): tf.Variable {
    const v = tf.variable(t, true); // unnamed: tf.js names are page-wide, and two models may exist at once
    t.dispose();
    this.vars.set(name, v);
    return v;
  }

  private v(name: string) {
    return this.vars.get(name)!;
  }

  private layerNorm(x: tf.Tensor, g: tf.Variable, b: tf.Variable): tf.Tensor {
    const { mean, variance } = tf.moments(x, -1, true);
    return x.sub(mean).div(variance.add(1e-5).sqrt()).mul(g).add(b);
  }

  /**
   * x: int32 [batch, time] (time ≤ context) → logits [batch, time, vocab]: a guess for the next char at *every*
   * position at once, which is why training is so much more efficient than Lab 01's one guess per window.
   * Pass a `trace` to collect what happened inside, layer by layer (for the attention and brain views).
   * `training`: apply dropout, i.e. randomly silence a share of what each layer adds, so she can't lean on any
   * single path and has to learn patterns that survive it. Never while she answers you.
   */
  forward(x: tf.Tensor2D, trace?: Trace, training = false): tf.Tensor3D {
    const [B, T] = x.shape;
    const { dim: D, heads: H, vocabSize: V } = this.cfg;
    const Dh = D / H;
    const rate = training ? this.cfg.dropout ?? 0 : 0;
    const drop = (t: tf.Tensor) => (rate ? tf.dropout(t, rate) : t);
    let h: tf.Tensor = tf.gather(this.v('tok'), x).add(this.v('pos').slice([0, 0], [T, D]));
    const mask = this.mask.slice([0, 0], [T, T]);
    for (const L of this.blocks) {
      const a = this.layerNorm(h, L.ln1g, L.ln1b).reshape([B * T, D]);
      const heads = (w: tf.Variable) => tf.matMul(a, w).reshape([B, T, H, Dh]).transpose([0, 2, 1, 3]); // [B,H,T,Dh]
      const q = heads(L.wq), k = heads(L.wk), v = heads(L.wv);
      const weights = tf.softmax(tf.matMul(q, k, false, true).mul(1 / Math.sqrt(Dh)).add(mask)) as tf.Tensor4D;
      trace?.attention.push(weights);
      const mixed = tf.matMul(weights, v).transpose([0, 2, 1, 3]).reshape([B * T, D]);
      h = h.add(drop(tf.matMul(mixed, L.wo).reshape([B, T, D])));
      const m = this.layerNorm(h, L.ln2g, L.ln2b).reshape([B * T, D]);
      const fired = tf.relu(tf.matMul(m, L.w1).add(L.b1)); // [B*T, 4D]: how strongly each neuron fires
      trace?.neurons.push(fired);
      const ff = tf.matMul(fired, L.w2).add(L.b2);
      h = h.add(drop(ff.reshape([B, T, D])));
    }
    h = this.layerNorm(h, this.v('lnfg'), this.v('lnfb'));
    return tf.matMul(h.reshape([B * T, D]), this.v('head')).reshape([B, T, V]) as tf.Tensor3D;
  }

  /** Cross-entropy over every position: x [B,T] chars, y [B,T] the chars that really came next. */
  loss(x: tf.Tensor2D, y: tf.Tensor2D, training = false): tf.Scalar {
    return tf.tidy(() => {
      const V = this.cfg.vocabSize;
      const logits = this.forward(x, undefined, training).reshape([-1, V]);
      return tf.losses.softmaxCrossEntropy(tf.oneHot(y.reshape([-1]) as tf.Tensor1D, V), logits) as tf.Scalar;
    });
  }

  /**
   * Next-char probabilities after `ids`, plus, for that last position: what it attended to [layer][head][time]
   * and how the sampled neurons fired [layer][neuron].
   */
  peek(ids: number[]): { probs: Float32Array; attention: Float32Array[][]; neurons: Float32Array[] } {
    const T = ids.length, V = this.cfg.vocabSize, H = this.cfg.heads, C = this.cfg.context, L = this.cfg.layers;
    // Always run at the full 128 positions: the GPU compiles a program per input length (~1 s each, the first
    // time), so a growing reply would compile at nearly every letter. Padding on the RIGHT is free: the mask
    // stops any position from seeing later ones, so position T-1 computes exactly what it would unpadded.
    const padded = [...ids, ...new Array(C - T).fill(0)];
    // Everything packed into ONE tensor and read back once: each read makes the page wait for the GPU,
    // and separate reads per layer cost more than the maths itself (22 ms vs 8.5 ms per letter at the first size).
    // Position T-1 is picked with gather (the index is data, not part of the program), and full 128-wide
    // attention rows are read back; slicing by T on the GPU would again compile one program per length.
    const flat = tf.tidy(() => {
      const trace: Trace = { attention: [], neurons: [] };
      const logits = this.forward(tf.tensor2d([padded], [1, C], 'int32'), trace);
      const at = tf.tensor1d([T - 1], 'int32');
      const probs = tf.softmax(tf.gather(logits, at, 1).reshape([-1]));
      return tf.concat([
        probs,
        ...trace.attention.map((a) => tf.gather(a, at, 2).reshape([-1])),
        ...trace.neurons.map((n) => tf.gather(tf.gather(n, at, 0), this.probeNeurons, 1).reshape([-1])),
      ]).dataSync() as Float32Array;
    });
    let o = 0;
    const take = (n: number) => flat.slice(o, (o += n));
    const probs = take(V);
    const attention = Array.from({ length: L }, () => Array.from({ length: H }, () => take(C).slice(0, T)));
    const neurons = Array.from({ length: L }, () => take(PROBE_NEURONS));
    return { probs, attention, neurons };
  }

  /** Neuron → next-layer neuron link strengths for the sampled neurons, read in one go (see Wiring). */
  wiring(): Wiring {
    const n = PROBE_NEURONS * PROBE_NEURONS;
    const flat = tf.tidy(() =>
      tf.concat(this.blocks.slice(0, -1).map((b, l) =>
        tf.matMul(tf.gather(b.w2, this.probeNeurons, 0), tf.gather(this.blocks[l + 1].w1, this.probeNeurons, 1)).reshape([-1]),
      )).dataSync() as Float32Array,
    );
    return this.blocks.slice(0, -1).map((_, l) => flat.slice(l * n, (l + 1) * n));
  }

  /**
   * For a batch [B, context]: log-probability of every next char [B, C, V], and how the sampled neurons fired at
   * every position [B, C, layers × PROBE_NEURONS]. One pass, one read.
   */
  inspect(x: tf.Tensor2D): { logp: Float32Array; fired: Float32Array } {
    const [B, C] = x.shape, V = this.cfg.vocabSize;
    const flat = tf.tidy(() => {
      const trace: Trace = { attention: [], neurons: [] };
      const logp = tf.logSoftmax(this.forward(x, trace));
      const fired = tf.concat(trace.neurons.map((n) => tf.gather(n, this.probeNeurons, 1).reshape([B, C, PROBE_NEURONS])), 2);
      return tf.concat([logp.reshape([-1]), fired.reshape([-1])]).dataSync() as Float32Array;
    });
    return { logp: flat.slice(0, B * C * V), fired: flat.slice(B * C * V) };
  }

  getWeights(): Record<string, Float32Array> {
    return Object.fromEntries([...this.vars].map(([k, v]) => [k, v.dataSync() as Float32Array]));
  }

  setWeights(w: Record<string, Float32Array>) {
    for (const [k, v] of this.vars) {
      if (w[k]?.length !== v.size) throw new Error(`saved ${k} has ${w[k]?.length} numbers, model needs ${v.size}`);
    }
    for (const [k, v] of this.vars) tf.tidy(() => v.assign(tf.tensor(w[k], v.shape)));
  }

  get paramCount(): number {
    let n = 0;
    for (const v of this.vars.values()) n += v.size;
    return n;
  }

  dispose() {
    this.vars.forEach((v) => v.dispose());
    tf.dispose([this.mask, this.probeNeurons]);
  }
}
