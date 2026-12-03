import type { Clip } from '../body/stage';
import type { Mood } from '../brain/mood';
import { Wants, type Action, type Choice, type Context } from '../brain/drives';

// The desktop body of her drives (src/brain/drives.ts). Her drives decide *what* she wants to do; this turns
// that into places on your screen and clips to play, notices when she's done, and tells her drives about it.
// Nothing here decides for her, except two hard facts of life: asleep she naps, and while you hold her or
// chat with her she isn't off doing her own thing.

export type LifeInput = {
  now: number;
  mood: Mood;
  asleep: boolean;
  focus: number;
  idleSec: number;
  cursor: { x: number; y: number };
  at: { x: number; y: number };
  flying: boolean; // still on her way somewhere
  screen: { w: number; h: number; pad: number };
  stayPut: boolean;
  edges: boolean; // "Keep near the edges": she only wanders along the screen's edges and corners
  engaged: boolean;
};
/** What the body should do now. */
export type Step = { go?: { x: number; y: number; speed: number }; clip?: Clip; happy?: boolean };
/** For "Show her thoughts": what she's doing, why, and what else she might have done. */
export type Thought = { action: Action | 'nap' | 'busy'; drives: Wants['drives']; probs: Choice['probs'] | null; since: number };

const COLS = 4, ROWS = 3; // the screen as 12 areas, each remembering when she was last there
const EDGE_BAND = 40; // "keep near the edges": how far in from her closest allowed spot she may stop (px)
const NEAR_PX = 320;
const SWITCH_IF_BETTER = 0.35; // drop what she's doing if something else suddenly appeals this much more
const WANTS_KEY = 'mimi-wants';

export class Life {
  readonly wants: Wants;
  private current: { action: Action; started: number; until: number; moves: boolean } | null = null;
  private visited: number[] = new Array(COLS * ROWS).fill(0);
  private napping = false;
  private lastProbs: Choice['probs'] | null = null;
  private savedAt = 0;

  constructor() {
    let saved = null;
    try {
      saved = JSON.parse(localStorage.getItem(WANTS_KEY) ?? 'null');
    } catch {
      // fresh drives
    }
    this.wants = new Wants(saved);
  }

  thought(): Thought {
    return {
      action: this.napping ? 'nap' : this.current?.action ?? 'busy',
      drives: { ...this.wants.drives },
      probs: this.lastProbs,
      since: this.current?.started ?? 0,
    };
  }

  /** About once a second. */
  tick(s: LifeInput): Step | null {
    const { w, h, pad } = s.screen;
    this.visited[this.cell(s.at.x, s.at.y, w, h)] = s.now;
    const c = this.context(s);
    this.wants.tick(1, c);
    this.save(s.now);

    if (s.asleep) {
      this.current = null;
      if (this.napping) return null;
      this.napping = true;
      if (s.stayPut) return null; // staying put: she dozes off right where she is
      return { go: { x: w - pad - 20, y: h - pad - 10, speed: 120 } }; // her nap corner
    }
    this.napping = false;
    if (s.engaged) {
      this.current = null; // whatever she was doing is over; she'll choose afresh when you let her be
      return null;
    }

    const cur = this.current;
    if (cur) {
      const finished = cur.moves ? !s.flying && s.now - cur.started > 800 : s.now >= cur.until;
      if (finished || s.now - cur.started > 20_000) {
        this.wants.done(cur.action);
        this.current = null;
      } else {
        // Change of heart: you started typing right next to her, say. Dropped, so it satisfies nothing.
        const sc = this.wants.scores(c);
        if (Math.max(...Object.values(sc)) - sc[cur.action] > SWITCH_IF_BETTER) this.current = null;
        else return null;
      }
    }

    const choice = this.wants.choose(c);
    this.lastProbs = choice.probs;
    return this.start(choice.action, s);
  }

  /** You did something to her: passed on to her drives. */
  feel(sense: Parameters<Wants['feel']>[0]) {
    this.wants.feel(sense);
  }

  private start(action: Action, s: LifeInput): Step {
    const e = s.mood.energy, speed = 220 + 320 * e;
    const { w, h, pad } = s.screen;
    const begin = (moves: boolean, ms = 0) => { this.current = { action, started: s.now, until: s.now + ms, moves }; };
    switch (action) {
      case 'explore': {
        begin(true);
        return { go: { ...this.exploreSpot(w, h, pad, s.edges), speed } };
      }
      case 'approach': {
        begin(true);
        const side = s.cursor.x > w / 2 ? -1 : 1;
        return { go: { x: s.cursor.x + side * 180, y: s.cursor.y + 30, speed } };
      }
      case 'retreat': {
        begin(true);
        // Straight away from your cursor, ~420 px; if a wall's in the way, the far corner instead.
        const dx = s.at.x - s.cursor.x, dy = s.at.y - s.cursor.y, d = Math.hypot(dx, dy) || 1;
        let x = s.cursor.x + (dx / d) * 420, y = s.cursor.y + (dy / d) * 420;
        if (x < pad || x > w - pad || y < pad || y > h - pad) {
          x = s.cursor.x < w / 2 ? w - pad : pad;
          y = s.cursor.y < h / 2 ? h - pad : pad;
        }
        return { go: { x, y, speed: 320 } };
      }
      case 'look_around':
        begin(false, 3000);
        return { clip: 'look_around' };
      case 'show_off': {
        begin(false, 2600);
        const clips: Clip[] = ['hop', 'wave', 'ear_wiggle'];
        return { clip: clips[Math.floor(Math.random() * clips.length)], happy: true };
      }
      case 'watch':
        begin(false, 6000 + Math.random() * 6000); // eyes on you (they follow your cursor anyway)
        return {};
      case 'rest':
        begin(false, (6 + 10 * (1 - e)) * 1000 * (0.7 + Math.random() * 0.6));
        return {};
    }
  }

  /**
   * Somewhere to wander to: one of the three areas she's seen least recently, a random spot inside it.
   * With `edges`, only areas on the screen's border count, and the spot is pushed against that border (a top-row
   * area: near the top; a corner: into the corner), so she stays out of the middle of your work.
   */
  exploreSpot(w: number, h: number, pad: number, edges: boolean): { x: number; y: number } {
    const onBorder = (i: number) => { const cx = i % COLS, cy = Math.floor(i / COLS); return cx === 0 || cx === COLS - 1 || cy === 0 || cy === ROWS - 1; };
    const order = this.visited.map((t, i) => [t, i]).filter(([, i]) => !edges || onBorder(i)).sort((a, b) => a[0] - b[0]).slice(0, 3);
    const i = order[Math.floor(Math.random() * order.length)][1];
    const cx = i % COLS, cy = Math.floor(i / COLS);
    let x = ((cx + 0.15 + Math.random() * 0.7) / COLS) * w, y = ((cy + 0.15 + Math.random() * 0.7) / ROWS) * h;
    if (edges) {
      const band = () => Math.random() * EDGE_BAND;
      if (cx === 0) x = pad + band(); else if (cx === COLS - 1) x = w - pad - band();
      if (cy === 0) y = pad + band(); else if (cy === ROWS - 1) y = h - pad - band();
    }
    return { x: Math.max(pad, Math.min(w - pad, x)), y: Math.max(pad, Math.min(h - pad, y)) };
  }

  private context(s: LifeInput): Context {
    const oldest = Math.min(...this.visited);
    return {
      mood: s.mood,
      present: s.idleSec < 60,
      focus: s.focus,
      near: Math.hypot(s.cursor.x - s.at.x, s.cursor.y - s.at.y) < NEAR_PX,
      novelty: Math.min(1, (s.now - oldest) / 120_000), // somewhere unseen for 2+ minutes = fully new
      canMove: !s.stayPut,
    };
  }

  private cell(x: number, y: number, w: number, h: number) {
    const cx = Math.max(0, Math.min(COLS - 1, Math.floor((x / w) * COLS)));
    const cy = Math.max(0, Math.min(ROWS - 1, Math.floor((y / h) * ROWS)));
    return cy * COLS + cx;
  }

  private save(now: number) {
    if (now - this.savedAt < 10_000) return;
    this.savedAt = now;
    try {
      localStorage.setItem(WANTS_KEY, JSON.stringify(this.wants.drives));
    } catch {
      // no storage: her drives start fresh next time
    }
  }
}
