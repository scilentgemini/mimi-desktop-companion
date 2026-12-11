// The OS bridge from electron/preload.cjs, typed. Opened as a plain web page (no Electron) everything here is a
// quiet no-op, so index.html still works in a browser for quick looks: she just can't see past the window.

type Off = () => void;
type On<T> = (fn: (data: T) => void) => Off;
import type { Settings } from './settings';
import type { OllamaChatResponse } from '../brain/engines';
import type { MemoryData, QuestWorkspace } from '../brain/memory';
import type { Action } from '../brain/actions';

import type { FileQuery, FoundFile, KnownFolder } from '../brain/files';

export type Activity = { idle: number; focus: number };
export type Rect = { x: number; y: number; width: number; height: number };
export type AppWindow = QuestWorkspace & { id: string };
export type AudioDevice = { id: string; name: string; kind: 'output' | 'input'; isDefault: boolean; hint: string };

export type Desk = {
  platform: string;
  /** Her window's place on the desktop. `was`/`why` when it moved to another screen; `screens`: every screen's work area. */
  onScreen: On<Rect & { was?: Rect; why?: 'drag' | 'call' | 'choice' | 'refit'; screens?: Rect[] }>;
  /** She was carried or thrown past her screen's edge to this desktop point: main moves her to the screen there. */
  cross(x: number, y: number): void;
  screenNow(): Promise<Rect & { screens: Rect[] }>;
  /** Her listeners are set up: main sends settings, quiet, hidden, power (and the welcome on first launch). */
  ready(): void;
  /** Find your files (electron/files.js). Names and folders come back; the paths stay in main. */
  findFiles(q: FileQuery): Promise<{ files?: FoundFile[]; total?: number; off?: boolean; error?: string }>;
  /** List app names and window titles only for an explicit app-switch or work-session request. */
  listAppWindows(): Promise<{ ok: boolean; windows?: AppWindow[]; error?: string }>;
  /** Focus a window from the latest list; main revalidates the choice before acting. */
  focusAppWindow(id: string): Promise<{ ok: boolean; windowSelected?: boolean; error?: string }>;
  /** List active speakers/headphones and microphones (raw OS IDs stay in main behind short-lived tokens). */
  listAudioDevices(): Promise<{ ok: boolean; devices?: AudioDevice[]; error?: string }>;
  /** Switch the system's default speaker or microphone to a device from the latest list. */
  switchAudioDevice(id: string): Promise<{ ok: boolean; device?: { name: string; kind: 'output' | 'input' }; openedSettings?: boolean; error?: string }>;
  /** Open (or show in its folder) the n-th file of the latest list. Programs are always only shown. */
  /** Open one of the standard folders (Downloads, Documents, …). */
  openKnownFolder(name: KnownFolder): Promise<{ ok: boolean; error?: string }>;
  openFile(n: number, how: 'open' | 'show'): Promise<{ ok: boolean; shown?: boolean; error?: string }>;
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
  /** First launch: she asks which brain you'd like (Welcome.tsx). */
  onWelcome: On<void>;
  /** keyWindow: Settings opened at Brain for a Cloudflare key (none saved yet). */
  welcome(choice: 'cloudflare' | 'local' | 'tiny'): Promise<{ ok: boolean; keyWindow?: boolean }>;
  /** Opens ollama.com/download in your browser. */
  getOllama(): void;
  /** Downloads her local model through Ollama; progress (0–100) comes through onPullProgress. */
  ollamaPull(): Promise<{ ok: boolean; error?: string }>;
  onPullProgress: On<number>;
  /** A newer version of her is out; start = you already said yes (tray, Settings). See UpdateOffer.tsx. */
  onUpdate: On<{ version: string; start?: boolean }>;
  /** Downloads and installs it, then she restarts. Resolves only if that didn't happen (manual: the download page opened). */
  updateStart(): Promise<{ ok: boolean; error?: string; manual?: boolean; why?: string }>;
  /** "later": she doesn't offer this version again until her next start. */
  updateLater(): void;
  onUpdateProgress: On<number>;
  /** Her memory file (memory.json in the app's data folder). */
  /** null = nothing saved yet; { broken } = the file was unreadable (kept aside as `keptAs`, if it could be moved). */
  memoryLoad(): Promise<MemoryData | { broken: true; keptAs: string | null } | null>;
  memorySave(data: MemoryData): void;
  onMemoryWiped: On<void>;
  focus(): void;
  /** Do one of her allowed actions (main checks it again). `url` for websites and searches. */
  /** `info`: what main found out (volume as text; free space, memory, … as an object for actions.ts resultLine). */
  act(action: (Action | { type: 'trash_count' }) & { url?: string }): Promise<{ ok: boolean; error?: string; info?: unknown }>;
  /** You said yes to opening this app/site: she won't ask again ("app:spotify", "site:youtube.com"). */
  allow(key: string): void;
  /** Her ears' speech model: downloaded once (~40 MB), then read from her data folder. */
  voiceStatus(): Promise<{ ready: boolean }>;
  voiceDownload(): Promise<{ ok: boolean; error?: string; mb?: number }>;
  voiceRead(): Promise<Uint8Array>;
  /** macOS asks once for the microphone; false if you said no. */
  micAccess(): Promise<boolean>;
  /** Your spoken sentence (a base64 16 kHz WAV) to Cloudflare's Whisper, with your saved key (main process only). */
  cloudTranscribe(wavBase64: string): Promise<string>;
  /** One chat call to her Cloudflare brain (Workers AI), with your saved key; returns the model's `result`. */
  cloudChat(input: object): Promise<unknown>;
  /** The same, streamed: `onText` gets the reply so far as it arrives; resolves with the whole reply text. */
  cloudChatStream(input: object, onText: (soFar: string) => void): Promise<string>;
  onVoiceProgress: On<number>;
  /** Tap-to-talk shortcut or tray "Talk to her (voice)". */
  onListenOnce: On<void>;
  /** "Hide for 1 hour" started (true) or ended (false). */
  onHidden: On<boolean>;
  /** Bring her back if she's hidden ("Hide for 1 hour"): a reminder is due. */
  showNow(): void;
  /** "Quiet for 1 hour": the time it ends (ms), or 0 when not quiet. */
  onQuiet: On<number>;
  /** Start a bounded focus session (1–240 minutes) using Quiet mode; reminders still appear in place. */
  focusFor(minutes: number): Promise<{ ok: boolean; until?: number; error?: string }>;
  /** End an active timed focus session; does not end ordinary Quiet mode. */
  endFocusSession(): Promise<{ ok: boolean; error?: string }>;
  /** The current focus-session end time (ms), or 0 when there is no timed session. */
  onFocusTimer: On<number>;
  /** A timed focus session ended normally (not when Quiet was ended early). */
  onFocusEnded: On<void>;
  /** Low power (automatic): on battery, macOS Low Power Mode or running hot. `why` is shown in Settings → Look. */
  onPower: On<{ low: boolean; why: string }>;
  release(): void;
};

const none: On<never> = () => () => {};
const stub: Desk = {
  platform: 'web',
  onScreen: none, cross: () => {},
  findFiles: async () => ({ error: 'no computer to search here' }),
  listAppWindows: async () => ({ ok: false, error: "i can't find app windows in a browser" }),
  focusAppWindow: async () => ({ ok: false, error: "i can't switch app windows in a browser" }),
  listAudioDevices: async () => ({ ok: false, error: "i can't check audio devices in a browser" }),
  switchAudioDevice: async () => ({ ok: false, error: "i can't switch audio devices in a browser" }),
  openKnownFolder: async () => ({ ok: false }),
  openFile: async () => ({ ok: false }),
  screenNow: async () => ({ x: 0, y: 0, width: innerWidth, height: innerHeight, screens: [] }), ready: () => {}, onCursor: none, onActivity: none, onAway: none, onBack: none,
  onSummon: none, onCome: none, onBlur: none, onSettings: none, onApp: none, appNow: async () => null,
  setClickable: () => {}, focus: () => {}, release: () => {}, showNow: () => {}, onQuiet: none, focusFor: async () => ({ ok: false, error: 'focus sessions need the desktop app' }), endFocusSession: async () => ({ ok: false, error: 'focus sessions need the desktop app' }), onFocusTimer: none, onFocusEnded: none, onPower: none,
  act: async () => ({ ok: false, error: "i can't do that in a browser" }), allow: () => {},
  voiceStatus: async () => ({ ready: false }), voiceDownload: async () => ({ ok: false, error: 'no main process' }),
  voiceRead: async () => new Uint8Array(), micAccess: async () => false, cloudTranscribe: async () => { throw new Error('no main process'); },
  cloudChat: async () => { throw new Error('no main process'); },
  cloudChatStream: async () => { throw new Error('no main process'); }, onVoiceProgress: none, onListenOnce: none, onHidden: none,
  ollama: async () => ({ error: 'ollama-unreachable' }), // a plain browser has no main process to ask
  ollamaStatus: async () => ({ running: false, hasModel: false }),
  onWelcome: none, welcome: async () => ({ ok: false }), getOllama: () => {},
  ollamaPull: async () => ({ ok: false, error: 'no main process' }), onPullProgress: none,
  onUpdate: none, updateStart: async () => ({ ok: false, error: 'no main process' }), updateLater: () => {}, onUpdateProgress: none,
  memoryLoad: async () => null, memorySave: () => {}, onMemoryWiped: none,
};

export const desk: Desk = (window as unknown as { desk?: Desk }).desk ?? stub;
export const inElectron = desk !== stub;
