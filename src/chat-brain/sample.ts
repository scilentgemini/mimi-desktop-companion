/**
 * Pick the next character id from the model's prediction.
 *
 * @param probs        one probability per vocabulary character (sums to 1)
 * @param temperature  creativity dial: ~0 = always the safest choice,
 *                     1 = follow the model's odds exactly, >1 = wilder and more random
 * @returns            the chosen character's index
 */
export function sampleIndex(probs: Float32Array, temperature: number): number {
  let best = 0;
  for (let i = 1; i < probs.length; i++) if (probs[i] > probs[best]) best = i;
  // Near 0 the power below explodes; the limit of temperature sampling is just "take the favourite".
  if (temperature < 0.01) return best;

  // Reshape her odds: p ** (1/T). T < 1 sharpens them, T > 1 flattens them.
  // Dividing by the favourite first keeps the biggest weight at 1, so nothing underflows to 0.
  const weights = Array.from(probs, (p) => (p / probs[best]) ** (1 / temperature));
  const total = weights.reduce((a, b) => a + b, 0);

  // Weighted die: lay the weights end to end, drop a random point on the line, see whose slice it hits.
  let r = Math.random() * total;
  for (let i = 0; i < weights.length; i++) {
    r -= weights[i];
    if (r < 0) return i;
  }
  return weights.length - 1; // float rounding can leave r a hair above 0
}
