// A drawing loop that only wakes up when there's a frame to draw.
//
// requestAnimationFrame fires on every screen refresh (120 times a second on a ProMotion Mac), and each one makes
// Chromium run a whole frame cycle, even if the callback then decides "not yet" and returns. Mimi is usually drawn
// at 5–24 fps, so her two loops (movement in Companion, drawing in stage.js) were waking 240 times a second to skip
// almost every time: ~3% of a CPU core with nothing drawn at all. Here a timer sleeps until shortly before the
// next frame is due, then one requestAnimationFrame lines the frame up with the screen as before.

/** How long between frames, in ms: 0 = every refresh, Infinity = paused (checked again every PAUSED_CHECK_MS). */
export type Gap = () => number;

const PAUSED_CHECK_MS = 250; // paused (screen locked, not loaded yet): how often to ask again
const EARLY_MS = 3; // wake a little before the frame is due: the next refresh then lands on or just after it

export function pacedLoop(tick: (now: number) => void, gap: Gap) {
  let raf = 0, timer = 0, last = 0, stopped = false;
  const run = (now: number) => {
    raf = 0;
    if (stopped) return;
    last = now;
    tick(now);
    schedule();
  };
  const schedule = () => {
    if (stopped || raf || timer) return;
    const ms = gap();
    if (ms === Infinity) {
      timer = window.setTimeout(() => { timer = 0; schedule(); }, PAUSED_CHECK_MS);
      return;
    }
    // Frames land on a shared grid (multiples of the gap since the page started), not "gap after my last frame":
    // her movement loop and her drawing loop run at the same rate, so on the grid they wake together and the
    // window is put together once per frame. Each on its own timer, they drifted apart and the window was
    // composited twice as often (measured: 60 wake-ups a second for 24 fps).
    const now = performance.now();
    let due = (Math.floor(now / ms) + 1) * ms;
    if (due - last < ms / 2) due += ms; // just drew (a late frame): skip the grid point right after it
    const wait = due - now - EARLY_MS;
    if (wait > 1) timer = window.setTimeout(() => { timer = 0; raf = requestAnimationFrame(run); }, wait);
    else raf = requestAnimationFrame(run);
  };
  schedule();
  return {
    /** The gap just got shorter (or she's unpaused): don't wait out the old one. */
    wake() {
      clearTimeout(timer);
      timer = 0;
      schedule();
    },
    stop() {
      stopped = true;
      clearTimeout(timer);
      cancelAnimationFrame(raf);
    },
  };
}
