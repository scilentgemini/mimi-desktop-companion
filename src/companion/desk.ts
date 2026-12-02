// The OS bridge from electron/preload.cjs, typed. Opened as a plain web page (no Electron) everything here is a
// quiet no-op, so index.html still works in a browser for quick looks: she just can't see past the window.

type Off = () => void;
type On<T> = (fn: (data: T) => void) => Off;
import type { Settings } from './settings';
import type { OllamaChatResponse } from '../brain/engines';
import type { MemoryData } from '../brain/memory';

export type Activity = { idle: number; focus: number };

export type Desk = {
  platform: string;
  onScreen: On<{ x: number; y: number; width: number; height: number }>;
  onCursor: On<{ x: number; y: number }>;
  onActivity: On<Activity>;
  onAway: On<string>;
  onBack: On<string>;
  onSummon: On<void>;
  onCome: On<void>;
  onBlur: On<void>;
  onSettings: On<Partial<Settings>>;
  /** The app in front changed (only while "Notice which app I'm using" is on); null = she stopped noticing. */
  onApp: On<{ name: string; id: string } | null>;
  /** The app in front right now (null when she isn't noticing apps), for a page that just loaded. */
  appNow(): Promise<{ name: string; id: string } | null>;
  setClickable(on: boolean): void;
  /** One chat request to the local Ollama server, through the main process. */
  ollama(body: object): Promise<OllamaChatResponse>;
  ollamaStatus(): Promise<{ running: boolean; hasModel: boolean }>;
  /** Her memory file (memory.json in the app's data folder). */
  /** null = nothing saved yet; { broken } = the file was unreadable (kept aside as `keptAs`, if it could be moved). */
  memoryLoad(): Promise<MemoryData | { broken: true; keptAs: string | null } | null>;
  memorySave(data: MemoryData): void;
  onMemoryWiped: On<void>;
  focus(): void;
  /** Bring her back if she's hidden ("Hide for 1 hour"): a reminder is due. */
  showNow(): void;
  /** "Quiet for 1 hour": the time it ends (ms), or 0 when not quiet. */
  onQuiet: On<number>;
  release(): void;
};

const none: On<never> = () => () => {};
const stub: Desk = {
  platform: 'web',
  onScreen: none, onCursor: none, onActivity: none, onAway: none, onBack: none,
  onSummon: none, onCome: none, onBlur: none, onSettings: none, onApp: none, appNow: async () => null,
  setClickable: () => {}, focus: () => {}, release: () => {}, showNow: () => {}, onQuiet: none,
  ollama: async () => ({ error: 'ollama-unreachable' }), // a plain browser has no main process to ask
  ollamaStatus: async () => ({ running: false, hasModel: false }),
  memoryLoad: async () => null, memorySave: () => {}, onMemoryWiped: none,
};

export const desk: Desk = (window as unknown as { desk?: Desk }).desk ?? stub;
export const inElectron = desk !== stub;
