// Mimi's mood: three numbers between 0 and 1 that her senses push around and time pulls back to normal.
// Pure logic: no page, no 3D. Any body (website, desktop, phone) feeds it senses and reads her mood back.

export type Mood = { energy: number; happiness: number; patience: number };

/** Things she can notice. The body reports them; she decides how she feels about them. */
export type Sense =
  | { type: 'heard'; intent: string } // her ears sorted a message (see intent.ts)
  | { type: 'poked' } // clicked
  | { type: 'dragged' } // spun around
  | { type: 'near' } // the cursor came over her
  | { type: 'petted' } // stroked: the cursor going back and forth over her head
  | { type: 'played' } // a game of tag ended
  | { type: 'hurt' } // you insulted her (care.ts insultLevel)
  | { type: 'activity' } // any input at all: you're still there
  | { type: 'milestone' } // she just learned a big step
  | { type: 'confused' } // she got worse on unseen text
  | { type: 'returned'; awayMs: number }; // you came back to the page

export type LogEntry = { at: number; text: string };
export type MindState = { mood: Mood; asleep: boolean; savedAt: number };

const clamp = (v: number) => Math.min(1, Math.max(0, v));
const MIN = 60_000;
const HOUR = 60 * MIN;
const IDLE_AFTER = 30_000; // quiet this long and she starts to tire
const SLEEP_BELOW = 0.12; // energy at which, if you're still quiet, she dozes off
const NEAR_EVERY = 15_000; // a hovering cursor only counts once per 15 s

/** Her "normal" for this hour: lively in the morning, flat after midnight. */
export function baseline(hour: number): Mood {
  const energy = hour < 6 ? 0.25 : hour < 11 ? 0.8 : hour < 17 ? 0.65 : hour < 22 ? 0.55 : 0.35;
  return { energy, happiness: 0.6, patience: 1 };
}

// How fast each feeling settles back to baseline: half the gap closes in this many seconds.
const HALF_LIFE = { energy: 300, happiness: 180, patience: 40 };

// What each sense does to her, and the reason shown in the mood panel. Tweak freely: this is her personality.
const EFFECTS: Record<string, { d: Partial<Mood>; why: string }> = {
  greeting: { d: { energy: 0.15, happiness: 0.1 }, why: 'you said hi' },
  goodbye: { d: { happiness: -0.05 }, why: 'you said bye' },
  thanks: { d: { happiness: 0.1 }, why: 'you thanked her' },
  praise: { d: { happiness: 0.2 }, why: 'you praised her' },
  question: { d: { energy: 0.05 }, why: 'you asked her something' },
  other: { d: { energy: 0.03 }, why: 'you talked to her' },
  poked: { d: { patience: -0.18, happiness: 0.02 }, why: 'you poked her' },
  dragged: { d: { patience: -0.25, energy: 0.05 }, why: 'you spun her around' },
  near: { d: { happiness: 0.02 }, why: 'you came close' },
  petted: { d: { happiness: 0.12, patience: 0.15, energy: -0.02 }, why: 'you petted her' }, // calms her, a little sleepy, like a cat
  played: { d: { happiness: 0.15, energy: -0.08 }, why: 'you played tag with her' }, // fun, and tiring
  hurt: { d: { happiness: -0.25, patience: -0.2 }, why: 'you were unkind to her' },
  milestone: { d: { happiness: 0.15, energy: 0.05 }, why: 'she learned a big step' },
  confused: { d: { happiness: -0.04 }, why: 'unseen text got harder' },
};

export class Mind {
  mood: Mood;
  asleep: boolean;
  log: LogEntry[] = [];
  private lastInput: number;
  private lastNear = 0;

  constructor(saved: MindState | null, now = Date.now()) {
    this.lastInput = now;
    this.asleep = false;
    if (!saved) {
      this.mood = baseline(new Date(now).getHours());
      return;
    }
    // While you were away her feelings kept settling, as if the time had passed.
    this.mood = { ...saved.mood };
    this.settle(Math.min((now - saved.savedAt) / 1000, 24 * 3600), new Date(now).getHours());
  }

  /** Call about once a second. `busy` = she has work to do (training), so she doesn't tire from your silence. */
  tick(dtSeconds: number, now = Date.now(), busy = false) {
    this.settle(dtSeconds, new Date(now).getHours());
    const idle = now - this.lastInput;
    if (!busy && idle > IDLE_AFTER) this.mood.energy = clamp(this.mood.energy - 0.004 * dtSeconds); // dozes after ~2–3 quiet minutes
    if (!this.asleep && !busy && idle > IDLE_AFTER && this.mood.energy < SLEEP_BELOW) {
      this.asleep = true;
      this.note('she dozed off: tired and nobody around', now);
    }
  }

  /** She notices something. Returns false when it changed nothing worth reacting to. */
  sense(s: Sense, now = Date.now()): boolean {
    if (s.type === 'near') {
      if (now - this.lastNear < NEAR_EVERY) return false;
      this.lastNear = now;
    }
    if (s.type !== 'milestone' && s.type !== 'confused') this.lastInput = now;
    if (this.asleep && s.type !== 'milestone' && s.type !== 'confused') {
      this.asleep = false;
      this.mood.energy = clamp(this.mood.energy + 0.15);
      this.note('you woke her up', now);
    }
    if (s.type === 'activity') return false;
    if (s.type === 'returned') {
      const days = s.awayMs > 24 * HOUR;
      this.push(days ? { happiness: 0.25, energy: 0.15 } : { happiness: 0.1, energy: 0.1 }, days ? 'you came back after a long time: she missed you' : 'you came back', now);
      return true;
    }
    const key = s.type === 'heard' ? (s.intent in EFFECTS ? s.intent : 'other') : s.type;
    this.push(EFFECTS[key].d, EFFECTS[key].why, now);
    return true;
  }

  /** How long since you last did anything (ms). */
  quietFor(now = Date.now()): number {
    return now - this.lastInput;
  }

  save(now = Date.now()): MindState {
    return { mood: { ...this.mood }, asleep: this.asleep, savedAt: now };
  }

  private settle(dt: number, hour: number) {
    const base = baseline(hour);
    for (const k of Object.keys(HALF_LIFE) as (keyof Mood)[]) {
      const keep = 0.5 ** (dt / HALF_LIFE[k]); // exponential: big gaps close fast, small ones gently
      this.mood[k] = base[k] + (this.mood[k] - base[k]) * keep;
    }
  }

  private push(d: Partial<Mood>, why: string, now: number) {
    const parts: string[] = [];
    for (const [k, v] of Object.entries(d) as [keyof Mood, number][]) {
      this.mood[k] = clamp(this.mood[k] + v);
      parts.push(`${v > 0 ? '+' : '−'}${k}`);
    }
    this.note(`${why}: ${parts.join(', ')}`, now);
  }

  private note(text: string, at: number) {
    this.log = [{ at, text }, ...this.log].slice(0, 8);
  }
}
