// The Settings window's link to the main process: `window.panel` from electron/settings-preload.cjs.
// In a plain browser (npm run dev, opening /settings.html) a stub with her defaults, so the page still renders.

import { DEFAULT_SETTINGS, type Settings } from '../companion/settings';

/** The settings main keeps, including the few only main uses (shortcut, start at login). */
export type AllSettings = Settings & { hotkey: string; startAtLogin: boolean };
export type Key = { value: string; label: string };

export type PanelState = {
  settings: AllSettings;
  choices: Record<string, [value: string, label: string][]>; // radio choices, as main lists them
  hotkeys: Key[]; // summon shortcuts to pick from
  listenKeys: Key[]; // talk shortcuts
  taken: { summon: boolean; talk: boolean }; // picked, but another app already owns it
  power: { low: boolean; why: string };
  cf: { saved: boolean; accountId: string };
  packaged: boolean; // the installed app (not dev)
  version: string;
  platform: string;
};

type Off = () => void;
export type Panel = {
  get(): Promise<PanelState>;
  set(key: string, value: string | boolean): Promise<boolean>;
  onState(fn: (s: PanelState) => void): Off;
  onGoto(fn: (section: string) => void): Off;
  forgetAllowed(key?: string): Promise<boolean>;
  open(what: 'memory' | 'log' | 'forget' | 'lab'): void;
  cfSave(accountId: string, token: string): Promise<{ ok: boolean; error?: string }>;
  cfRemove(): Promise<boolean>;
  ollamaStatus(): Promise<{ running: boolean; hasModel: boolean }>;
  ollamaPull(): Promise<{ ok: boolean; error?: string }>;
  onPullProgress(fn: (pct: number) => void): Off;
  getOllama(): void;
};

const none = () => () => {};
const stub: Panel = {
  get: async () => ({
    settings: { ...DEFAULT_SETTINGS, hotkey: 'off', startAtLogin: false },
    choices: {}, hotkeys: [], listenKeys: [], taken: { summon: false, talk: false },
    power: { low: false, why: '' }, cf: { saved: false, accountId: '' }, packaged: false, version: 'dev', platform: 'web',
  }),
  set: async () => false, onState: none, onGoto: none, forgetAllowed: async () => false, open: () => {},
  cfSave: async () => ({ ok: false, error: 'no main process' }), cfRemove: async () => false,
  ollamaStatus: async () => ({ running: false, hasModel: false }),
  ollamaPull: async () => ({ ok: false, error: 'no main process' }), onPullProgress: none, getOllama: () => {},
};

export const panel: Panel = (window as unknown as { panel?: Panel }).panel ?? stub;
