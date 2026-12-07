// Her settings, chosen in the Settings window (src/settings/) or the tray's quick switches. The main process (electron/main.js) stores only the choice
// names in settings.json and sends them here whenever they change; what each choice *means* lives here, next to
// the code that uses it. To add a choice: add it to the menu in main.js and give it a value below.

export type Settings = {
  style: '3d' | 'pixel'; // her look: the 3D body, or pixel art drawn from it (src/body/pixel.js)
  brain: 'local' | 'cloudflare' | 'tiny'; // who answers when you talk to her (src/brain/engines.ts)
  localModel: string; // the Ollama model for 'local'
  size: 'small' | 'medium' | 'large';
  speed: 'calm' | 'normal' | 'zippy';
  personality: 'steady' | 'balanced' | 'impulsive';
  replies: 'careful' | 'normal' | 'playful';
  stayPut: boolean;
  edges: boolean; // when she wanders, she keeps to the edges and corners of the screen (life.ts)
  showThoughts: boolean;
  noticeApps: boolean; // she knows which app you're using (name only); off by default
  noticeWindows: boolean; // she can read window titles only on request, to switch apps or start a work session; off by default
  allowed: string[]; // apps/sites you've said yes to opening ("app:spotify", "site:youtube.com")
  speak: boolean; // she reads her replies out loud (system voice, offline)
  listen: boolean; // she listens for "mimi" all the time (offline recognition, microphone on)
  listenHotkey: string; // tap-to-talk shortcut
  hearing: 'local' | 'cloudflare' | 'basic'; // who turns your spoken sentence into text (ears.ts transcribe)
};

export const DEFAULT_SETTINGS: Settings = {
  style: 'pixel',
  brain: 'local', localModel: 'bonsai-2:4b',
  size: 'small', speed: 'normal', personality: 'balanced', replies: 'normal', stayPut: false, edges: false, showThoughts: false, noticeApps: false, noticeWindows: false,
  allowed: [], speak: false, listen: false, listenHotkey: 'CommandOrControl+Shift+Enter', hearing: 'local',
};

/** Her canvas on screen, px. */
export const SIZE_PX: Record<Settings['size'], number> = { small: 140, medium: 190, large: 250 };
/** Multiplies every flight she makes (her own trips and when you call her), not throws. */
export const SPEED: Record<Settings['speed'], number> = { calm: 0.6, normal: 1, zippy: 1.6 };
/** Softmax temperature for her choices (src/brain/drives.ts): how often she does the less obvious thing. */
export const IMPULSE: Record<Settings['personality'], number> = { steady: 0.06, balanced: 0.12, impulsive: 0.24 };
/** Temperature for her chat-brain's replies: careful sticks to what she knows best, playful takes chances. */
export const REPLY_TEMP: Record<Settings['replies'], number> = { careful: 0.3, normal: 0.5, playful: 0.8 };
