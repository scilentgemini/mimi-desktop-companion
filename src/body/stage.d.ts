// Types for stage.js (Mimi's three.js body).
export type Clip =
  | 'idle' | 'blink' | 'ear_wiggle' | 'hop' | 'look_around' | 'nod'
  | 'point_left' | 'point_right' | 'settle' | 'think' | 'travel' | 'wave';

export type Expression = 'happy' | 'wide' | null;

export interface MimiStage {
  dispose(): void;
  /** Play a one-shot clip (random friendly reaction when omitted). Ignored while another one plays, unless `interrupt`. */
  react(name?: Clip, interrupt?: boolean): void;
  /** A short, procedural dance; reduced-motion mode keeps the movement subtle. */
  dance(): void;
  resize(force?: boolean): void;
  /** think clip + pulsing eye glow while true */
  think(on: boolean): void;
  express(name: Expression, ms?: number): void;
  smile(on: boolean): void;
  /** Eye glow: 1 normal, ~0.3 asleep, >1.05 pulses (thinking). */
  glow(v: number): void;
  /** Lid droop 0..1 (1 = the sleepy look). */
  drowsy(v: number): void;
  attend(el: Element | null): void;
  pointAt(el: Element): boolean;
  setSleepAllowed(on: boolean): void;
  /** Asleep: eyes shut, head and arms hang. Waking (false) plays a blink and a stretch, then wide eyes. */
  sleep(on: boolean): void;
  /** spin in turns; lean/tip in radians; lift in metres; vx/vy her speed on screen (px/s, swings her arms); moving = flying. */
  /** Her shadow's centre on screen (window CSS px). */
  floorSpot(): { x: number; y: number };
  setPose(pose: Partial<{ spin: number; lean: number; tip: number; lift: number; bob: number; bobVel: number; air: number; follow: number; vx: number; vy: number; moving: boolean }>): void;
  /** True when this window point is on her body (raycast against her meshes). */
  hitTest(clientX: number, clientY: number): boolean;
  /** Her look: '3d' (default) or 'pixel' (pixel art drawn from the same live body). */
  setStyle(style: '3d' | 'pixel'): void;
  /** Pixel mode: CSS pixels per art pixel (0 in 3D), so a host can move her in whole art pixels. */
  pixelSize(): number;
  /** Cap how often she's drawn (frames per second); 120+ = every screen refresh, 0 = stop drawing. */
  setFps(fps: number): void;
  /** Low power: 3D drawn at 1x resolution instead of up to 2x. */
  setLowPower(on: boolean): void;
  /** Look at a window point, even far outside her canvas. */
  lookAt(clientX: number, clientY: number): void;
  setTravelling(on: boolean): void;
  has(name: Clip): boolean;
  isBusy(): boolean;
  justDragged(): boolean;
}

export function createMimiStage(
  host: HTMLElement,
  opts?: { reduced?: boolean; onReady?: () => void; floorShadow?: boolean; dragSpin?: boolean },
): MimiStage;
