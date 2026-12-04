// How Mimi moves around the screen: pure motion maths, no DOM and no three.js. Each frame the page asks
// step(dt) and gets back where she is plus how her body should lean, and stage.js plays the lean.
//
// Four modes:
//   hover   stays at a spot, bobbing gently (a hovering robot is never perfectly still)
//   fly     heads for a target: speeds up, cruises, slows down to arrive (no sudden starts or stops)
//   held    you're dragging her: she trails your hand a little, like something with weight
//   thrown  you let go mid-swing: she glides on with that speed, air slows her, then she catches herself

export type Mode = 'hover' | 'fly' | 'held' | 'thrown';
export type FlightFrame = {
  x: number; // her centre, window pixels
  y: number;
  bob: number; // extra vertical offset in px for the hover bob (kept apart so it never drifts her)
  bobVel: number; // how fast the bob moves, px/s (+ = down): her ears trail it
  air: number; // 0 = hovering at her usual height, 1 = lifted right up (held, or flung hard): her shadow shrinks
  lean: number; // radians, banking into the direction of travel
  tip: number; // radians, nose down when diving, up when climbing
  spin: number; // turns, a slight turn of the whole body toward where she's going
  vx: number; // px/s, for her balancing arms
  vy: number;
  mode: Mode;
  landed: boolean; // true on the one frame she arrives / catches herself
};

const ACCEL = 3.2; // how quickly she reaches the speed she wants (1/s); lower = floatier
const ARRIVE_PX = 140; // starts slowing down this far from the target
const THROW_DRAG = 2.4; // air drag after a throw (1/s): a hard fling carries ~speed/2.4 px
const BOUNCE = 0.45; // how much speed survives hitting a screen edge
const SINK = 6; // asleep she floats this much lower (px)

export class Flight {
  x: number;
  y: number;
  vx = 0;
  vy = 0;
  mode: Mode = 'hover';
  private tx: number;
  private ty: number;
  private speed = 300; // cruise speed for the current trip (px/s)
  private hold = { x: 0, y: 0 };
  private t = Math.random() * 10; // bob phase
  private bobAmp = 4; // current bob height (px), eased toward its target so starting/stopping never jumps
  private sink = 0; // how far she has sunk while asleep (px, up to SINK)
  private bounds = { w: 800, h: 600, pad: 80 };
  private lean = 0;
  private tip = 0;
  private spin = 0;
  private air = 0;

  /** Is there another screen at this point (window pixels)? Then a throw sails through that edge instead of bouncing. */
  through: ((x: number, y: number) => boolean) | null = null;

  constructor(x: number, y: number) {
    this.x = this.tx = x;
    this.y = this.ty = y;
  }

  /** The area she may move in (the window) and how far her centre must stay from its edges. */
  setBounds(w: number, h: number, pad: number) {
    this.bounds = { w, h, pad };
    this.tx = this.clampX(this.tx);
    this.ty = this.clampY(this.ty);
  }

  /** Her window moved (to another screen): the same spot on the desktop is (dx, dy) away in the new window. */
  shift(dx: number, dy: number) {
    this.x += dx; this.y += dy;
    this.tx += dx; this.ty += dy;
    this.hold = { x: this.hold.x + dx, y: this.hold.y + dy };
  }

  /** Put her right here, no flight (and hover here). */
  place(x: number, y: number) {
    this.x = this.tx = x;
    this.y = this.ty = y;
    this.vx = this.vy = 0;
    if (this.mode !== 'held') this.mode = 'hover';
  }

  /** Fly somewhere at about `speed` px/s. */
  goTo(x: number, y: number, speed = 300) {
    if (this.mode === 'held') return;
    this.tx = this.clampX(x);
    this.ty = this.clampY(y);
    this.speed = speed;
    this.mode = 'fly';
  }

  /** How far she still has to go (0 when hovering). */
  remaining(): number {
    return this.mode === 'fly' ? Math.hypot(this.tx - this.x, this.ty - this.y) : 0;
  }

  grab(x: number, y: number) {
    this.mode = 'held';
    this.hold = { x, y };
  }

  moveHand(x: number, y: number) {
    this.hold = { x, y };
  }

  release() {
    if (this.mode === 'held') this.mode = 'thrown';
  }

  step(dt: number, asleep = false): FlightFrame {
    dt = Math.min(dt, 0.1); // a long pause mustn't teleport her; 0.1 s still lets a 10 fps hover keep real time
    let landed = false;
    const { w, h, pad } = this.bounds;

    if (this.mode === 'held') {
      // Follow the hand through a stiff spring; her velocity is measured, so letting go keeps the swing.
      const k = 1 - Math.exp(-18 * dt);
      const nx = this.x + (this.hold.x - this.x) * k, ny = this.y + (this.hold.y - this.y) * k;
      this.vx = (nx - this.x) / dt;
      this.vy = (ny - this.y) / dt;
      this.x = nx;
      this.y = ny;
    } else if (this.mode === 'thrown') {
      const keep = Math.exp(-THROW_DRAG * dt);
      this.vx *= keep;
      this.vy *= keep;
      this.x += this.vx * dt;
      this.y += this.vy * dt;
      // Edges are soft walls: she bumps off them and loses some speed. Unless another screen is on the other side
      // and she's flying that way: then she sails on through (the page moves her window there).
      const outX = this.x < pad ? -1 : this.x > w - pad ? 1 : 0, outY = this.y < pad ? -1 : this.y > h - pad ? 1 : 0;
      // (Moving inward from beyond an edge, just after crossing onto this screen, isn't a wall: she glides on in.)
      if (outX && outX === Math.sign(this.vx) && !this.through?.(outX < 0 ? -2 : w + 2, this.y)) { this.x = this.clampX(this.x); this.vx *= -BOUNCE; }
      if (outY && outY === Math.sign(this.vy) && !this.through?.(this.x, outY < 0 ? -2 : h + 2)) { this.y = this.clampY(this.y); this.vy *= -BOUNCE; }
      if (Math.hypot(this.vx, this.vy) < 50) { // slow enough: she catches herself right here
        this.mode = 'hover';
        this.tx = this.x;
        this.ty = this.y;
        landed = true;
      }
    } else {
      // Steering: the speed she *wants* points at the target, full cruise when far, shrinking to zero as she
      // arrives. Her actual speed eases toward it, which gives the ease-in at the start for free.
      const dx = this.tx - this.x, dy = this.ty - this.y;
      const dist = Math.hypot(dx, dy);
      const want = this.mode === 'fly' ? Math.min(this.speed, (this.speed * dist) / ARRIVE_PX) : 0;
      const wx = dist > 0.01 ? (dx / dist) * want : 0, wy = dist > 0.01 ? (dy / dist) * want : 0;
      const k = 1 - Math.exp(-ACCEL * dt);
      this.vx += (wx - this.vx) * k;
      this.vy += (wy - this.vy) * k;
      this.x += this.vx * dt;
      this.y += this.vy * dt;
      if (this.mode === 'fly' && dist < 3 && Math.hypot(this.vx, this.vy) < 25) {
        this.mode = 'hover';
        landed = true;
      }
      if (this.mode === 'hover') { // settle exactly on the spot
        this.x += (this.tx - this.x) * k;
        this.y += (this.ty - this.y) * k;
      }
    }

    // Body language from motion. Leaning into a turn reads as "flying"; the numbers are small on purpose:
    // at full cruise she banks ~17° and her nose dips ~8°.
    const cruise = Math.max(this.speed, 300);
    const C = (v: number, m: number) => Math.max(-m, Math.min(m, v));
    const ease = 1 - Math.exp(-8 * dt);
    this.lean += (C(-this.vx / cruise, 1) * 0.3 - this.lean) * ease;
    this.tip += (C(this.vy / cruise, 1) * 0.14 - this.tip) * ease;
    this.spin += (C(this.vx / cruise, 1) * 0.05 - this.spin) * ease; // a little turn toward where she's heading

    // Hover bob: slow sine, smaller and slower while she sleeps. Held, she doesn't bob (your hand holds her).
    this.t += dt * (asleep ? 0.55 : 1);
    const ampTarget = this.mode === 'held' ? 0 : asleep ? 2 : 4;
    this.bobAmp += (ampTarget - this.bobAmp) * (1 - Math.exp(-2.5 * dt)); // ~1 s to settle or start again
    // Asleep she also sinks a little lower (SINK px), easing down over a few seconds: resting, not hovering.
    this.sink += ((asleep && this.mode !== 'held' ? SINK : 0) - this.sink) * (1 - Math.exp(-(asleep ? 0.7 : 3) * dt));
    const bob = Math.sin(this.t * 2.1) * this.bobAmp + this.sink;
    const bobVel = Math.cos(this.t * 2.1) * 2.1 * this.bobAmp * (asleep ? 0.55 : 1);

    // Height off her "ground": picked up = all the way up; flung = up with the speed, sinking back as air slows
    // her. Rises quickly (you lift her) and comes down slower, so the shadow grows back as she lands.
    const speed = Math.hypot(this.vx, this.vy);
    const airTarget = this.mode === 'held' ? 1 : this.mode === 'thrown' ? Math.min(1, 0.35 + speed / 900) : 0;
    this.air += (airTarget - this.air) * (1 - Math.exp(-(airTarget > this.air ? 8 : 3) * dt));

    return { x: this.x, y: this.y, bob, bobVel, air: this.air, lean: this.lean, tip: this.tip, spin: this.spin, vx: this.vx, vy: this.vy, mode: this.mode, landed };
  }

  private clampX(x: number) {
    return Math.max(this.bounds.pad, Math.min(this.bounds.w - this.bounds.pad, x));
  }
  private clampY(y: number) {
    return Math.max(this.bounds.pad, Math.min(this.bounds.h - this.bounds.pad, y));
  }
}
