import type { Reaction } from './intent';
import type { Mood, Sense } from './mood';

// Mood → what her body does. Two kinds of output, both plain data so any body can play them:
//   reaction: a one-off clip/expression for a moment (you said hi, you poked her)
//   posture:  how she carries herself all the time (eye glow, droopy lids, how keenly she follows you)

export type Posture = { glow: number; drowsy: number; follow: number; smile: boolean; asleep: boolean };

const grumpy = (m: Mood) => m.patience < 0.35;
const tired = (m: Mood) => m.energy < 0.3;
const joyful = (m: Mood) => m.happiness > 0.8 && m.energy > 0.5;

/**
 * The moment's reaction, from her mood just before it happened. `base` is what intents.json says for a message; mood bends it:
 * a grumpy Mimi won't wave, a tired one nods instead of hopping, a joyful one adds happy eyes.
 */
export function reactionFor(s: Sense, m: Mood, base: Reaction = {}): Reaction | null {
  switch (s.type) {
    case 'poked':
    case 'dragged':
      if (grumpy(m)) return { clip: 'look_around', express: 'wide', ms: 700 }; // "stop it"
      return s.type === 'poked' ? { clip: pick(['wave', 'nod', 'ear_wiggle', 'hop', 'look_around']) } : null; // a drag already shows
    case 'petted':
      return grumpy(m) ? { clip: 'ear_wiggle' } : { clip: pick(['ear_wiggle', 'nod', 'hop', 'wave']), express: 'happy', ms: 1800 }; // even a grumpy Mimi softens
    case 'hurt':
      return { clip: 'look_around' }; // no hop, no smile: she looks away for a moment
    case 'played':
      return tired(m) ? { clip: 'nod', express: 'happy', ms: 1500 } : { clip: 'hop', express: 'happy', ms: 2000 };
    case 'near':
      return tired(m) || grumpy(m) ? null : { clip: 'ear_wiggle' };
    case 'returned':
      return s.awayMs > 24 * 3600_000 ? { clip: 'hop', express: 'happy', ms: 2500 } : { clip: 'wave' };
    case 'milestone':
      return { clip: 'hop', express: 'happy', ms: 1500 };
    case 'confused':
      return { clip: 'look_around' };
    case 'heard': {
      if (grumpy(m)) return { clip: 'ear_wiggle' }; // she heard you, she's just not in the mood
      let clip = base.clip;
      if (tired(m) && (clip === 'hop' || clip === 'wave')) clip = 'nod'; // too sleepy for big moves
      const r: Reaction = { ...base, clip };
      if (joyful(m) && r.express === undefined) Object.assign(r, { express: 'happy', ms: 2000 });
      return r;
    }
    default:
      return null;
  }
}

export function postureFor(m: Mood, asleep: boolean): Posture {
  if (asleep) return { glow: 0.3, drowsy: 1, follow: 0, smile: false, asleep: true };
  return {
    glow: 0.6 + 0.5 * m.energy, // brighter eyes when she's lively
    drowsy: m.energy < 0.3 ? (0.3 - m.energy) / 0.3 * 0.7 : 0, // lids start to droop below 0.3
    follow: 0.35 + 0.65 * m.energy * (grumpy(m) ? 0.4 : 1), // grumpy: she half-ignores your cursor
    smile: m.happiness > 0.82 && !grumpy(m),
    asleep: false,
  };
}

/** One word for the mood panel. */
export function moodWord(m: Mood, asleep: boolean): string {
  if (asleep) return 'asleep';
  if (grumpy(m)) return 'grumpy';
  if (tired(m)) return 'sleepy';
  if (joyful(m)) return 'overjoyed';
  if (m.happiness > 0.68) return 'cheerful';
  if (m.happiness < 0.35) return 'a bit down';
  return 'calm';
}

function pick<T>(xs: T[]): T {
  return xs[Math.floor(Math.random() * xs.length)];
}
