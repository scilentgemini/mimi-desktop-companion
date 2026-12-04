// Playing with her: petting and tag. Pure logic, no DOM and no three.js: the page feeds in where the cursor and
// she are, and gets back what happened ("you started petting her", "she caught you") and where she should fly.
//
// Petting: no click needed. A stroke is the cursor going one way over her head and then back. One pass over her
// changes direction once at most, so a few changes of direction close together can only be petting.
//
// Tag, in rounds that swap who's it:
//   she's it   she chases your cursor, a little faster the longer it takes; touching it = "got you!"
//   you're it  she flies away whenever your cursor comes close; clicking her = you got her
// A round that takes too long ends the game, and so does anything that means you're busy (see Companion.tsx).

// --- Petting -------------------------------------------------------------------------------------------------

const STROKE_PX = 12; // a stroke must be at least this long, so a shaky hand isn't petting
const START_TURNS = 3; // this many changes of direction…
const START_WINDOW = 1500; // …within this many ms starts petting
const STOP_AFTER = 900; // petting ends this long after the last stroke

export type PetEvent = 'start' | 'stroke' | 'end';

export class Petting {
  active = false;
  since = 0; // when this petting began
  private dir = 0; // which way the cursor is going: -1 left, 1 right, 0 not yet known
  private turnX = 0; // where the current stroke began
  private lastX: number | null = null;
  private turns: number[] = []; // when recent strokes ended
  private lastStroke = 0;

  /** A cursor position. `onHead`: is it over her head right now? */
  feed(x: number, onHead: boolean, now: number): PetEvent | null {
    if (!onHead) { this.lastX = null; this.dir = 0; return null; } // off her head: a new stroke starts from scratch
    if (this.lastX === null) { this.lastX = this.turnX = x; return null; }
    const dx = x - this.lastX;
    this.lastX = x;
    if (dx === 0) return null;
    const d = Math.sign(dx);
    if (this.dir === 0) { this.dir = d; return null; }
    if (d === this.dir) return null;
    // Changed direction: if the stroke before it was long enough, it counts.
    const long = Math.abs(x - dx - this.turnX) >= STROKE_PX;
    this.dir = d;
    this.turnX = x - dx;
    if (!long) return null;
    this.lastStroke = now;
    this.turns = [...this.turns.filter((t) => now - t < START_WINDOW), now];
    if (this.active) return 'stroke';
    if (this.turns.length < START_TURNS) return null;
    this.active = true;
    this.since = now;
    return 'start';
  }

  /** Call now and then (each frame is fine): petting stops once the strokes do. */
  tick(now: number): PetEvent | null {
    if (!this.active || now - this.lastStroke < STOP_AFTER) return null;
    this.stop();
    return 'end';
  }

  stop() {
    this.active = false;
    this.turns = [];
    this.dir = 0;
    this.lastX = null;
  }
}

// --- Tag -----------------------------------------------------------------------------------------------------

export type It = 'mimi' | 'you';
export type TagInput = {
  now: number;
  cursor: { x: number; y: number };
  at: { x: number; y: number }; // her centre
  size: number; // her canvas, px
  screen: { w: number; h: number; pad: number };
};
/** What the page should do this moment. */
export type TagStep = {
  go?: { x: number; y: number; speed: number }; // fly there (speed before her Speed setting)
  event?: 'caught_you' | 'gave_up' | 'got_away';
};

const ROUND_MS = 30_000; // a round longer than this ends the game
const HEAD_START = 1500; // after a tag, the new chaser waits this long ("count to one!")
const CHASE_SPEED = 380; // px/s at the start of her chase…
const CHASE_GAIN = 14; // …plus this much per second it takes her…
const CHASE_MAX = 720; // …up to this
const FLEE_SPEED = 520;
const SCARED_PX = 260; // your cursor this close and she's off
const RETARGET_MS = 250; // how often she may change her mind about where to flee (more often looks twitchy)
const MAX_TAGS = 4; // a game is a few tags, not forever

export class Tag {
  it: It | null = null; // null = no game
  tags = 0;
  private roundStart = 0;
  private lastTarget = 0;

  get playing() { return this.it !== null; }

  start(it: It, now: number) {
    this.it = it;
    this.tags = 0;
    this.roundStart = now;
    this.lastTarget = 0;
  }

  stop() { this.it = null; }

  /** You clicked her while you're it. True = that was a tag (the click shouldn't open her chat). */
  tagged(now: number): boolean {
    if (this.it !== 'you' || now - this.roundStart < HEAD_START) return false;
    return this.swap(now);
  }

  /** Is the game over after this many tags? (Then `it` is null.) */
  private swap(now: number): boolean {
    this.tags++;
    this.it = this.tags >= MAX_TAGS ? null : this.it === 'mimi' ? 'you' : 'mimi';
    this.roundStart = now;
    this.lastTarget = 0;
    return true;
  }

  /** Every frame or so while playing. */
  step(i: TagInput): TagStep {
    if (!this.it) return {};
    const { now, cursor, at, size, screen } = i;
    const t = now - this.roundStart;
    if (t > ROUND_MS) {
      const event = this.it === 'mimi' ? 'gave_up' : 'got_away';
      this.it = null;
      return { event };
    }
    if (t < HEAD_START) return {}; // the new chaser waits a moment
    const dist = Math.hypot(cursor.x - at.x, cursor.y - at.y);

    if (this.it === 'mimi') {
      // Caught when she touches the cursor. Her centre can't reach the screen's edge, so a cursor hiding there
      // counts as caught once she's as close as she can get (and still within reach of her body).
      const reach = Math.hypot(Math.max(screen.pad, Math.min(screen.w - screen.pad, cursor.x)) - at.x, Math.max(screen.pad, Math.min(screen.h - screen.pad, cursor.y)) - at.y);
      if (dist < size * 0.3 || (reach < 12 && dist < size * 0.55)) { this.swap(now); return { event: 'caught_you' }; }
      if (now - this.lastTarget < RETARGET_MS / 2) return {};
      this.lastTarget = now;
      const speed = Math.min(CHASE_MAX, CHASE_SPEED + CHASE_GAIN * ((t - HEAD_START) / 1000));
      return { go: { x: cursor.x, y: cursor.y, speed } };
    }

    // You're it: keep away from the cursor.
    if (dist > SCARED_PX || now - this.lastTarget < RETARGET_MS) return {};
    this.lastTarget = now;
    const { w, h, pad } = screen;
    const clampX = (x: number) => Math.max(pad, Math.min(w - pad, x));
    const clampY = (y: number) => Math.max(pad, Math.min(h - pad, y));
    // Straight away from you…
    const ux = dist > 1 ? (at.x - cursor.x) / dist : Math.random() - 0.5, uy = dist > 1 ? (at.y - cursor.y) / dist : Math.random() - 0.5;
    let x = clampX(at.x + ux * 340), y = clampY(at.y + uy * 340);
    // …unless that's into a wall (cornered): then the corner furthest from you, which swings her past your side.
    if (Math.hypot(x - cursor.x, y - cursor.y) < SCARED_PX) {
      const corners = [[pad, pad], [w - pad, pad], [pad, h - pad], [w - pad, h - pad]];
      [x, y] = corners.reduce((a, b) => (Math.hypot(b[0] - cursor.x, b[1] - cursor.y) > Math.hypot(a[0] - cursor.x, a[1] - cursor.y) ? b : a));
    }
    return { go: { x, y, speed: FLEE_SPEED } };
  }
}

// --- Starting a game -----------------------------------------------------------------------------------------

/** Did you ask her to play? ("let's play!", "wanna play tag?", "play with me") Music and videos don't count. */
export function asksToPlay(message: string): boolean {
  const m = message.toLowerCase().replace(/[’']/g, '');
  if (/\b(music|song|songs|spotify|playlist|track|album|video|movie|podcast|radio|sound)\b/.test(m)) return false;
  return /\b(lets|wanna|want to|can we|shall we|should we|do you want to|you want to)\s+play\b/.test(m)
    || /\bplay\s+(tag|a game|with me|something|together)\b/.test(m)
    || /^\s*(mimi\s+)?tag\b/.test(m); // "tag!" / "tag, you're it"
}

const INVITE_KEY = 'mimi-play';
const INVITE_GAP = 3 * 3600_000; // at most once every 3 hours…
const INVITES_PER_DAY = 2; // …and twice a day

export type InviteInput = {
  now: number;
  idleSec: number;
  focus: number;
  energy: number;
  company: number; // her company drive
  asleep: boolean;
  busy: boolean; // chatting, replying, or something already in her bubble
  quiet: boolean; // quiet mode, a call, a film…
  stayPut: boolean;
};

/** Should she ask you to play right now? Checked every 15 s; she has to really want company and have the energy. */
export function wantsToPlay(i: InviteInput): boolean {
  if (i.asleep || i.busy || i.quiet || i.stayPut) return false;
  if (i.idleSec < 4 || i.idleSec > 120 || i.focus > 0.2) return false; // you've paused, but you're right there
  if (i.company < 0.6 || i.energy < 0.5) return false;
  const hour = new Date(i.now).getHours();
  if (hour < 9 || hour >= 22) return false;
  const past = invites();
  const today = new Date(i.now).toDateString();
  if (i.now - past.last < INVITE_GAP || (past.day === today && past.n >= INVITES_PER_DAY)) return false;
  return Math.random() < 0.25; // spread over a minute or so, not on the dot
}

/** She asked: remembered across restarts, so quitting and reopening her doesn't reset the limit. */
export function invited(now: number) {
  const past = invites();
  const today = new Date(now).toDateString();
  try {
    localStorage.setItem(INVITE_KEY, JSON.stringify({ last: now, day: today, n: (past.day === today ? past.n : 0) + 1 }));
  } catch {
    // no storage: the limit only lasts this session
  }
}

function invites(): { last: number; day: string; n: number } {
  try {
    return { last: 0, day: '', n: 0, ...JSON.parse(localStorage.getItem(INVITE_KEY) ?? '{}') };
  } catch {
    return { last: 0, day: '', n: 0 };
  }
}
