import type { Mood } from './mood';

// Mimi's drives: what she *wants*, as opposed to what she feels (mood.ts). Nobody tells her what to do; each
// drive rises and falls with what's happening, every action she knows is scored by how much it would satisfy
// her drives right now, and she picks one with a softmax, the same trick as the temperature in her chat replies:
// usually the most wanted, sometimes something a little less obvious. Pure logic, no page and no 3D: any body
// describes the situation (Context) and plays whichever Action she picks.
//
//   curiosity  grows while she stays in one part of the screen; exploring and looking around satisfy it
//   company    grows while you're around but leave her alone; you noticing her satisfies it (coming over only helps a bit:
//              it's *your* attention that counts)
//   space      grows when she's near your cursor while you're working; backing off satisfies it ("politeness")
//
// Energy and happiness come from her mood and colour everything: a tired Mimi explores less, a happy one shows off.

export type Drive = 'curiosity' | 'company' | 'space';
export type Action = 'explore' | 'look_around' | 'approach' | 'watch' | 'show_off' | 'retreat' | 'rest';
export type Drives = Record<Drive, number>;

/** What the body tells her about the moment. */
export type Context = {
  mood: Mood;
  present: boolean; // you're at the computer (recent input)
  focus: number; // 0..1 how steadily you're typing
  near: boolean; // she's close to your cursor
  novelty: number; // 0..1 how long since she visited the least-recently-seen part of the screen
  canMove: boolean; // false while "stay put"
};
export type Choice = { action: Action; scores: Record<Action, number>; probs: Record<Action, number> };

/** How impulsive she is: lower = does the obvious thing, higher = surprises. Softmax temperature. */
export const IMPULSIVENESS = 0.12;
const REPEAT_PENALTY = 0.12; // the same thing twice in a row is a little less appealing (she gets bored of it)

const clamp = (v: number) => Math.min(1, Math.max(0, v));

// What finishing each action does to her drives. Tweak freely: together with RISE below, this is her temperament.
const SATISFIES: Record<Action, Partial<Drives>> = {
  explore: { curiosity: -0.55 },
  look_around: { curiosity: -0.18 },
  approach: { company: -0.12 },
  watch: { company: -0.1 },
  show_off: { company: -0.2 },
  retreat: { space: -0.7 },
  rest: {},
};

export class Wants {
  drives: Drives;
  last: Action | null = null;
  /** Softmax temperature; IMPULSIVENESS unless a body lets you change it (the desktop tray does). */
  impulsiveness = IMPULSIVENESS;

  constructor(saved?: Partial<Drives> | null) {
    this.drives = { curiosity: 0.4, company: 0.3, space: 0, ...saved };
  }

  /** Called about once a second: drives drift with the situation. */
  tick(dt: number, c: Context) {
    const d = this.drives, e = c.mood.energy;
    // Curiosity: steady itch, faster when she's lively and there's somewhere she hasn't been in a while.
    d.curiosity = clamp(d.curiosity + dt * 0.003 * (0.5 + e) * (0.5 + c.novelty));
    // Company: wants you more while you're here but busy elsewhere; misses you slowly when you're gone.
    d.company = clamp(d.company + dt * (c.present ? 0.004 : 0.0012) * (0.6 + c.mood.happiness * 0.6));
    // Space: builds up fast when she's in your way while you type, fades when she isn't.
    d.space = clamp(d.space + dt * (c.near && c.focus > 0.2 ? 0.08 * c.focus : -0.03));
  }

  /** You did something to her (the same senses her mood gets). Attention is what company is really about. */
  feel(sense: 'poked' | 'heard' | 'near' | 'dragged' | 'returned' | 'petted' | 'played' | 'hurt') {
    const d = this.drives;
    if (sense === 'heard') d.company = clamp(d.company - 0.35);
    if (sense === 'poked') d.company = clamp(d.company - 0.2);
    if (sense === 'near') d.company = clamp(d.company - 0.08);
    if (sense === 'petted') d.company = clamp(d.company - 0.3);
    if (sense === 'played') { d.company = clamp(d.company - 0.5); d.curiosity = clamp(d.curiosity - 0.2); } // she's flown all over
    if (sense === 'hurt') d.space = clamp(d.space + 0.5); // she'd like a little distance
    if (sense === 'returned') d.company = clamp(d.company + 0.15); // oh, you're back: she wants to say hi
    if (sense === 'dragged') d.curiosity = clamp(d.curiosity - 0.15); // she's seen somewhere new, if not by choice
  }

  /** She finished doing it: the drives it serves are (partly) satisfied. */
  done(a: Action) {
    for (const [k, v] of Object.entries(SATISFIES[a]) as [Drive, number][]) this.drives[k] = clamp(this.drives[k] + v);
  }

  /**
   * How much each action appeals right now (roughly 0..1). Actions she *can't* do right now (moving while you've
   * told her to stay put, coming over when you're not there) are -Infinity, not 0: a softmax still gives a 0 some
   * chance (it only means "less appealing"), and that let her wander off ~1 time in 10 while staying put.
   */
  scores(c: Context): Record<Action, number> {
    const { curiosity, company, space } = this.drives;
    const e = c.mood.energy, happy = c.mood.happiness;
    const lively = 0.35 + 0.65 * e; // big moves need energy
    const here = c.present ? 1 : 0;
    const NO = -Infinity;
    const s: Record<Action, number> = {
      explore: c.canMove ? curiosity * lively * (0.6 + 0.4 * c.novelty) : NO,
      look_around: curiosity * 0.45,
      // coming over: not while you're typing hard, and not at all when you're not there
      approach: c.canMove && c.present ? company * lively * (c.near ? 0.05 : 1) * (1 - c.focus * 0.7) : NO,
      watch: company * 0.55 * here * (c.near ? 1 : 0.5),
      show_off: company * happy * here * (c.near ? 0.9 : 0.1) * (1 - c.focus),
      retreat: c.canMove ? space * 1.2 * (c.near ? 1 : 0.1) : NO,
      rest: 0.08 + (1 - e) * 0.4, // doing nothing is always an option, and it gets better as she tires
    };
    return s;
  }

  /**
   * Pick what to do. Softmax: p(a) ∝ e^(score / T). Every action keeps some chance, the best one usually wins,
   * and how often it *doesn't* is her impulsiveness. Joy makes her a bit more impulsive, tiredness less.
   */
  choose(c: Context): Choice {
    const scores = this.scores(c);
    // Only when picking something new: while she's doing it, it's judged on its own merits (see Life's change of heart).
    if (this.last) scores[this.last] -= REPEAT_PENALTY;
    const T = this.impulsiveness * (0.8 + 0.4 * c.mood.happiness) * (0.7 + 0.3 * c.mood.energy);
    const actions = Object.keys(scores) as Action[];
    const top = Math.max(...actions.map((a) => scores[a]));
    const w = actions.map((a) => Math.exp((scores[a] - top) / T)); // minus the top keeps e^x from overflowing
    const sum = w.reduce((a, b) => a + b, 0);
    const probs = Object.fromEntries(actions.map((a, i) => [a, w[i] / sum])) as Record<Action, number>;
    let r = Math.random(), action = actions[actions.length - 1];
    for (const a of actions) {
      r -= probs[a];
      if (r <= 0) { action = a; break; }
    }
    this.last = action;
    return { action, scores, probs };
  }
}
