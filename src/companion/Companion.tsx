import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type PointerEvent, type RefObject } from 'react';
import * as tf from '@tensorflow/tfjs';
import { MimiView } from '../body/MimiView';
import type { MimiStage } from '../body/stage';
import { useMimi } from '../mimi/useMimi';
import { onReturn, onTheHour } from '../brain/moments';
import { moodWord } from '../brain/behaviour';
import type { BodyAct, Engine, Reply } from '../brain/engine';
import { CloudflareEngine, OllamaEngine, TinyEngine } from '../brain/engines';
import { Memory, type Kept, type ProjectPlan } from '../brain/memory';
import { looksLikeKeeping, mustKeepFirst, planRevisionRequest, planningRequest, questCommand, quietPart, workProject, workSessionRequest } from '../brain/keeper';
import { pacedLoop } from '../body/paced';
import { CRISIS_LINE, GENTLE_MS, HELPLINE_URL, INSULT_STREAK_MS, QUIET_AFTER, QUIET_MS, hurtLine, inCrisis, insultLevel, looksLikeRefusal, maskSwears, safeReply } from '../brain/care';
import { asksForHelp, helpLine } from '../brain/help';
import { offIdentity } from '../brain/identity';
import { appOpenRequest, askedFor, askEveryTime, askLine, doingLine, focusSessionMinutes, focusSessionStopRequest, permissionKey, privateBrowserRequest, quickCommand, resultLine, siteUrl, type Action } from '../brain/actions';
import { answerClock } from '../brain/moments';
import { goodMoment, pickTopic } from '../brain/initiative';
import { answerWhatImDoing, appNote, asksWhatImDoing, isQuietApp, kindOf, type CurrentApp } from '../brain/apps';
import type { Turn } from '../brain/engine';
import { desk, type AppWindow, type AudioDevice, type Rect } from './desk';
import { audioInfoLine, pickAudioFromText, resolveAudioSwitch } from '../brain/audio';
import { Flight } from './flight';
import { Welcome } from './Welcome';
import { UpdateOffer } from './UpdateOffer';
import { Life, type Thought } from './life';
import { fileQuery, fileRequest, folderRequest, foundLine, whenLabel, type FileKind, type FoundFile } from '../brain/files';
import { Petting, Tag, asksToPlay, invited, wantsToPlay, type PetEvent, type TagStep } from './play';
import { DEFAULT_SETTINGS, IMPULSE, REPLY_TEMP, SIZE_PX, SPEED, type Settings } from './settings';
import { useReplyBrain } from './useReplyBrain';
import { Ears, type EarState } from './ears';
import { loadWhisper, transcribe } from './whisper';

/** 16 kHz mono float audio → a 16-bit WAV, base64 (what Cloudflare's Whisper accepts). */
function wavBase64(audio: Float32Array): string {
  const b = new DataView(new ArrayBuffer(44 + audio.length * 2));
  const str = (at: number, t: string) => { for (let i = 0; i < t.length; i++) b.setUint8(at + i, t.charCodeAt(i)); };
  str(0, 'RIFF'); b.setUint32(4, 36 + audio.length * 2, true); str(8, 'WAVE'); str(12, 'fmt ');
  b.setUint32(16, 16, true); b.setUint16(20, 1, true); b.setUint16(22, 1, true); b.setUint32(24, 16000, true);
  b.setUint32(28, 32000, true); b.setUint16(32, 2, true); b.setUint16(34, 16, true); str(36, 'data'); b.setUint32(40, audio.length * 2, true);
  for (let i = 0; i < audio.length; i++) b.setInt16(44 + i * 2, Math.max(-1, Math.min(1, audio[i])) * 0x7fff, true);
  const bytes = new Uint8Array(b.buffer);
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

// Mimi's desktop body. The window covers the whole screen but is see-through and click-through; only she
// (and her speech bubble) catch the mouse. Same mind, ears and chat-brain as the website (useMimi, useReplyBrain);
// what's new here is a body that flies (flight.ts), drives that decide what she does (src/brain/drives.ts,
// played by life.ts) and OS senses (electron/main.js).

// Size, speed, impulsiveness and reply style come from her Settings window: see settings.ts.
const AWAY_SEC = 5 * 60; // no input on the computer this long = you're away
const TYPE_MS = 22; // per letter when she "types" an answer that arrived all at once (the local model's)
const CHAT_IDLE_CLOSE_MS = 10_000;
const FORGET_CHAT_MS = 3 * 60_000; // a new conversation after this long without one
const POS_KEY = 'mimi-desk-pos';
const SILLY_LINE_CHANCE = 0.2;
const SILLY_LINE_COOLDOWN_MS = 60_000;
const PETTING_QUIPS = [
  'my ears are doing their own little dance.',
  "i could get used to this. don't tell anyone.",
  'okay, that was a five-star head pat.',
  'i am very busy enjoying this.',
];
const POKE_QUIPS = [
  'boop received. returning one tiny boop.',
  "you found my boop button. it's me.",
  'i shall pretend that was an official inspection.',
  'one click, one very important hello.',
];

type QuestOffer = { title: string; outline?: string[]; steps?: string[] };
type PendingPlan = { request: string; fallbackOffer?: QuestOffer; autoTrack?: boolean };
type WorkWindowPrompt = { questId: string; stepIndex: number; stepText: string; windows: AppWindow[] };

function matchingAppWindow(target: string, windows: AppWindow[]): AppWindow | null {
  const key = target.toLowerCase().replace(/[^a-z0-9]/g, '');
  if (key.length < 2) return null;
  const ranked = windows.map((window, index) => {
    const appName = window.appName.toLowerCase().replace(/[^a-z0-9]/g, '');
    const appId = window.appId.toLowerCase().replace(/[^a-z0-9]/g, '');
    const title = window.title.toLowerCase().replace(/[^a-z0-9]/g, '');
    const score = appName === key || appId === key ? 3
      : key.length >= 3 && (appName.includes(key) || appId.includes(key)) ? 2
        : target.trim().includes(' ') && (title === key || title.includes(key)) ? 1
          : 0;
    return { window, index, score };
  }).filter((item) => item.score > 0).sort((a, b) => b.score - a.score || a.index - b.index);
  return ranked[0]?.window ?? null;
}

function projectPlanText(plan: ProjectPlan): string {
  const outline = plan.outline.map((item, index) => `${index + 1}. ${item}`).join('\n');
  const steps = plan.steps.map((item, index) => `${index + 1}. ${item}`).join('\n');
  return `for "${plan.title}", i'd include:\n${outline}\n\nthen i'd tackle it in this order:\n${steps}\n\nwant me to track these steps as a quest?`;
}

// How often she's drawn. A 120 Hz screen redrawing a hovering robot all day was her biggest battery cost (~37% of a
// CPU core), so she only gets every frame when something moves fast. Tune freely: these are frames per second.
const FPS = {
  moving: 60, // flying, held, thrown, playing a clip, thinking out loud
  watching: 40, // your cursor just moved: her head and eyes follow it
  chatting: 30, // bubble open, nothing else happening
  hovering: 24, // just bobbing: a 4 px bob moves under a pixel per frame at this rate
  away: 12, // you've left the keyboard
  asleep: 10,
  locked: 0, // screen locked or the Mac asleep: nobody can see her, so she isn't drawn at all
};
// Low power (automatic: on battery, Low Power Mode, running hot; see electron/main.js watchPower). About half,
// where it hardly shows: hovering and sleeping are most of her day. Moving stays fluid enough to follow.
const LOW_FPS: typeof FPS = { moving: 30, watching: 30, chatting: 20, hovering: 15, away: 8, asleep: 5, locked: 0 };

function startPos(): [number, number] {
  try {
    const p = JSON.parse(localStorage.getItem(POS_KEY) ?? 'null');
    if (p) return [p.x * innerWidth, p.y * innerHeight];
  } catch {
    // first time: default spot
  }
  return [innerWidth - 120, innerHeight - 100];
}

const inside = (r: DOMRect, x: number, y: number, m = 6) => x >= r.left - m && x <= r.right + m && y >= r.top - m && y <= r.bottom + m;

/** Why her picked brain couldn't answer, in a few words for the note under the chat. */
function unreachable(e: unknown): string {
  const why = String((e as Error)?.message ?? e).replace(/^Error invoking remote method '[^']+': (Error: )?/, '');
  if (/no Cloudflare key/i.test(why)) return 'no Cloudflare key saved: Settings → Brain';
  if (/refused/i.test(why)) return 'Cloudflare refused the key';
  if (/fetch failed|timeout|aborted|ENOTFOUND|network/i.test(why)) return "Cloudflare couldn't be reached";
  if (/ollama/i.test(why)) return 'local model not running';
  return why.slice(0, 80);
}

/**
 * Pixel style: a little puff of dust when she lands after a throw or a long trip, kicked out sideways from her
 * shadow. Square chunks a whole number of art pixels big, moving in 4 frames (steps) like hand-drawn pixel art.
 * Plain DOM, not three.js: it lives on the desktop under her, and is gone in under half a second.
 */
function kickDust(x: number, y: number, art: number) {
  const layer = document.getElementById('dust');
  if (!layer || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const snap = (v: number) => Math.round(v / art) * art;
  for (let i = 0; i < 6; i++) {
    const side = i % 2 ? 1 : -1, n = Math.floor(i / 2);                 // three each side, near ones low and big
    const bit = document.createElement('i');
    const size = art * (n === 0 ? 5 : 4);
    bit.style.cssText = `left:${snap(x + side * (12 + n * 8)) - size / 2}px;top:${snap(y - n * art * 2) - size / 2}px;` +
      `width:${size}px;height:${size}px;--dx:${snap(side * (18 + n * 10))}px;--dy:${snap(-(4 + n * 5))}px;` +
      `animation-delay:${n * 30}ms;background:${n === 1 ? '#cbc2d1' : '#e2dce6'}`;
    bit.addEventListener('animationend', () => bit.remove());
    layer.appendChild(bit);
  }
}

// A small heart, the way her art is drawn: 7×6 art pixels in pixel style, a smooth mauve one in 3D.
const HEART = ['.XX.XX.', 'XXXXXXX', 'XXXXXXX', '.XXXXX.', '..XXX..', '...X...'];

// Her sleep z's, drawn like her art in pixel style: a small one and a big one, in turns.
const ZEDS = [['XXXX', '..X.', '.X..', 'XXXX'], ['XXXXX', '...X.', '..X..', '.X...', 'XXXXX']];

/** One "z" drifting up and away from her head while she sleeps. Same layer and drawing as her hearts. */
function floatZ(x: number, y: number, art: number, big: boolean) {
  const layer = document.getElementById('dust');
  if (!layer || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const z = document.createElement('b');
  if (art) {
    const snap = (v: number) => Math.round(v / art) * art;
    const shape = ZEDS[big ? 1 : 0], cell = art * 2; // each dot of the z is 2×2 art pixels: readable, still her pixels
    z.className = 'zed pixel';
    z.style.cssText = `left:${snap(x)}px;top:${snap(y)}px;width:${cell}px;height:${cell}px;--dx:${snap(26)}px;--rise:${-snap(48)}px;` +
      `box-shadow:${shape.flatMap((row, r) => [...row].map((c, col) => (c === 'X' ? `${col * cell}px ${r * cell}px` : ''))).filter(Boolean).join(',')};`;
  } else {
    z.className = 'zed';
    z.textContent = 'z';
    z.style.cssText = `left:${x}px;top:${y}px;--dx:26px;--rise:-48px;font-size:${big ? 22 : 15}px`;
  }
  z.addEventListener('animationend', () => z.remove());
  layer.appendChild(z);
}

/** Hearts floating up from her head while you pet her. Plain DOM in the same layer as her dust. */
function floatHearts(x: number, y: number, art: number, n = 1) {
  const layer = document.getElementById('dust');
  if (!layer || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  for (let i = 0; i < n; i++) {
    const h = document.createElement('b');
    const dx = (Math.random() - 0.5) * 50, rise = 50 + Math.random() * 30;
    if (art) { // pixel style: one art pixel, drawn out to a heart with box-shadows, moving in steps like her dust
      const snap = (v: number) => Math.round(v / art) * art;
      h.className = 'heart pixel';
      h.style.cssText = `left:${snap(x + dx - 3 * art)}px;top:${snap(y)}px;width:${art}px;height:${art}px;--rise:${-snap(rise)}px;` +
        `box-shadow:${HEART.flatMap((row, r) => [...row].map((c, col) => (c === 'X' ? `${col * art}px ${r * art}px` : ''))).filter(Boolean).join(',')};`;
    } else {
      h.className = 'heart';
      h.textContent = '♥';
      h.style.cssText = `left:${x + dx}px;top:${y}px;--rise:${-rise}px;font-size:${14 + Math.random() * 8}px`;
    }
    h.style.animationDelay = `${i * 120}ms`;
    h.addEventListener('animationend', () => h.remove());
    layer.appendChild(h);
  }
}

export function Companion() {
  const mimi = useMimi();
  const brain = useReplyBrain();
  const stageRef = useRef<MimiStage | null>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const focusTimerRef = useRef<HTMLDivElement>(null);
  const bubbleRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const flight = useMemo(() => new Flight(...startPos()), []);
  flight.through = (x, y) => act.current.onOtherScreen(x, y);
  const life = useMemo(() => new Life(), []);
  // Playing with her (play.ts): petting her head, and games of tag.
  const petting = useMemo(() => new Petting(), []);
  const tag = useMemo(() => new Tag(), []);
  // Dev only: poke at her from the DevTools console (`__mimi.life.thought()`, `__mimi.life.wants.drives`).
  if (import.meta.env.DEV) {
    (window as unknown as { __mimi: object }).__mimi = {
      life, flight, stage: () => stageRef.current, s: () => s, petting, tag, play: () => act.current.startGame(), // dev: start a game of tag
      invite: () => act.current.invite(), // dev: she asks you to play
      memory: () => memory, talk: () => act.current.startTalking(), // dev: inspect her memory, make her speak first
      mind: mimi.mind, // dev: __mimi.mind().nodOff() puts her to sleep, a click wakes her
      ears: () => ears, // dev: ears.hearRecording(samples) tests listening without a microphone
      whisper: (audio: Float32Array) => transcribe(audio), // dev: compare Whisper with Vosk on recordings
    };
  }
  // Per-frame / per-sense state that must not re-render React.
  const s = useRef({
    cursor: { x: -1e4, y: -1e4 },
    focus: 0,
    idle: 0,
    awaySince: 0,
    settings: DEFAULT_SETTINGS,
    size: SIZE_PX[DEFAULT_SETTINGS.size], // her canvas, px
    pad: Math.round(SIZE_PX[DEFAULT_SETTINGS.size] * 0.38), // her centre stays this far inside the screen edges
    speed: 1,
    clickable: false,
    over: false,
    press: null as null | { x: number; y: number; ox: number; oy: number; moved: boolean },
    thrown: false,
    travelling: false,
    longTrip: false, // this trip was long enough for the travel clip: she kicks up dust when she lands
    orderedUntil: 0,
    cursorAt: 0, // when the cursor last moved
    lastTalkAt: Date.now(), // last time you two talked (either side started it): no chatter right after launch
    started: { day: '', n: 0 }, // conversations she started today
    app: null as CurrentApp | null, // the app you're in (only with "Notice which app I'm using")
    quietUntil: 0, // "Quiet for 1 hour" (tray): until when
    hidden: false, // "Hide for 1 hour" (tray)
    earsBlocked: false, // microphone refused or the speech model failed: stop trying until settings change
    locked: false, // screen locked / Mac asleep
    fps: 0,
    lowPower: false, // the computer is on battery / in Low Power Mode / hot: LOW_FPS and 1x drawing
    wakeLoop: () => {}, // set by the frame loop: start the next frame now (pacedLoop.wake)
    forceFps: -1, // dev measuring only (__mimi.s().forceFps = 24): pin her rate; -1 = pick it as usual
    area: null as Rect | null, // her window on the desktop (it covers her screen); null until main says
    screens: [] as Rect[], // every screen's work area, desktop coordinates
    crossing: 0, // when she asked main to move her to the screen she was carried or thrown onto
    petNoticeAt: 0, // petting tells her mind about it every few seconds, not on every stroke
    sillyAt: 0, // petting and poke quips share a cooldown
    gentleUntil: 0, // after a message about hurting yourself (care.ts): gentle, no jokes, games or chatter
    insults: 0, // insults in a row (care.ts): the third and she goes quiet for a few minutes
    lastInsult: 0,
  }).current;
  const [thoughts, setThoughts] = useState<Thought | null>(null); // "Show her thoughts" (tray), null = hidden
  const showThoughts = useRef(false);
  const [chatOpen, setChatOpen] = useState(false);
  const [said, setSaid] = useState('');
  const [focusSessionUntil, setFocusSessionUntil] = useState(0);
  // First launch: her bubble asks which brain you'd like (Welcome.tsx) and nothing else talks over it.
  const [welcoming, setWelcoming] = useState(false);
  const welcomingRef = useRef(false);
  // A newer version of her (UpdateOffer.tsx) takes over her bubble the same way; it waits for the welcome to finish.
  const [offer, setOffer] = useState<{ version: string; start?: boolean } | null>(null);
  const offerRef = useRef<{ version: string; start?: boolean } | null>(null);
  const showOffer = useCallback((o: { version: string; start?: boolean } | null) => { offerRef.current = o; setOffer(o); }, []);
  const pendingOffer = useRef<{ version: string; start?: boolean } | null>(null);
  const endWelcome = useCallback(() => {
    welcomingRef.current = false;
    setWelcoming(false);
    if (pendingOffer.current) { showOffer(pendingOffer.current); pendingOffer.current = null; }
  }, [showOffer]);
  const endOffer = useCallback(() => showOffer(null), [showOffer]);
  const [replying, setReplying] = useState(false);
  const [draft, setDraft] = useState('');
  const history = useRef<Turn[]>([]);
  const lastChatAt = useRef(0);
  const talkRef = useRef(0);
  const sayTimer = useRef(0);
  const chatCloseTimer = useRef(0);
  const [brainNote, setBrainNote] = useState(''); // which brain answered, when it's not the one you picked
  // What she remembers about you (src/brain/memory.ts), loaded from memory.json; saved after every change.
  const memory = useMemo(() => new Memory(null), []);
  // Her memory file loads asynchronously. Until it has, nothing is written: saving her near-empty starting copy
  // would overwrite everything she remembers. A save asked for early happens right after the load (merged).
  // `loaded`: she can use her memory (reminders, conversation starters). `canSave`: she may write it. They differ
  // when her file was damaged and couldn't be moved aside: she works from memory but never overwrites that file.
  const memoryState = useRef({ loaded: false, canSave: true, saveWaiting: false, wiped: false });
  const memoryReady = useRef<Promise<void> | null>(null);
  const saveMemory = () => {
    const st = memoryState.current;
    if (!st.loaded) { st.saveWaiting = true; return; }
    if (st.canSave) desk.memorySave(memory.data);
  };
  const herLine = useRef(''); // a line she said by herself, so clicking her bubble can answer it
  // --- Ears (ears.ts): "mimi" wake word and tap-to-talk, offline ---------------------------------------------
  const [earState, setEarState] = useState<EarState>('off');
  const [hearing, setHearing] = useState(''); // what she's hearing so far
  const [youSaid, setYouSaid] = useState(''); // your last spoken sentence, shown above her answer
  const ears = useMemo(() => new Ears({
    loadModel: async () => {
      if (!(await desk.voiceStatus()).ready) {
        act.current.say('getting my ears ready… (a one-time 40 MB download)', { sticky: true, force: true });
        const r = await desk.voiceDownload();
        if (!r.ok) throw new Error(r.error ?? 'download failed');
      }
      const bytes = await desk.voiceRead();
      return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
    },
    onState: (st) => { setEarState(st); if (st !== 'listening') setHearing(''); },
    onWake: () => { stageRef.current?.react('ear_wiggle', true); stageRef.current?.express('wide', 600); },
    onPartial: (t) => setHearing(t),
    onHeard: (t) => {
      if (t) act.current.sendText(t);
      else act.current.say("hmm? i didn't catch that.", { force: true });
    },
    muted: () => !!window.speechSynthesis?.speaking, // never hear herself
    // Your sentence → text, with the engine you chose (Settings → Voice → Hearing). Throwing means "use Vosk's text".
    transcribe: async (audio) => {
      const how = act.current.hearing();
      if (how === 'local') return transcribe(audio, act.current.whisperProgress);
      if (how === 'cloudflare') {
        try {
          return await desk.cloudTranscribe(wavBase64(audio));
        } catch (e) {
          setBrainNote(`cloudflare didn't answer (${e instanceof Error ? e.message.replace(/^Error invoking remote method[^:]*: (Error: )?/, '') : e}), so basic hearing was used`);
          throw e;
        }
      }
      throw new Error('basic hearing'); // Vosk's own text
    },
  }), []);
  /** Local Whisper's one-time download (~75 MB), shown in her bubble. */
  const whisperProgress = (pct: number) => { if (pct < 100) say(`getting better ears… ${pct}%`, { sticky: true, force: true }); };
  /** Load local Whisper ahead of the first sentence, so that one isn't slow. */
  const warmHearing = () => { if (s.settings.hearing === 'local') loadWhisper(whisperProgress).catch(() => {}); };
  /** Before the first use: microphone permission. Problems are said once, then she stops trying. */
  const earsAllowed = async () => {
    if (s.earsBlocked) return false;
    if (!(await desk.micAccess())) {
      s.earsBlocked = true;
      say("i can't hear you: microphone access is off (System Settings → Privacy & Security → Microphone).", { sticky: true, force: true });
      return false;
    }
    return true;
  };
  const earsFailed = (e: unknown) => {
    s.earsBlocked = true;
    ears.stopMic();
    say(`my ears aren't working: ${e instanceof Error ? e.message : e}`, { sticky: true, force: true });
  };
  /** Tap to talk (shortcut, tray, the mic button): one sentence. */
  const listen = async () => {
    clearTimeout(chatCloseTimer.current);
    window.speechSynthesis?.cancel();
    if (!(await earsAllowed())) return;
    warmHearing();
    ears.listenOnce().catch(earsFailed);
  };
  // An action waiting for your yes: the first time opening an app or website (`key` is remembered on yes), or one
  // that's asked every time (sleep, emptying the trash: no key). In a ref too, for send().
  type Pending = { a: Action; url?: string; key: string | null };
  const [confirming, setConfirming] = useState<Pending | null>(null);
  const pending = useRef<Pending | null>(null);
  const ask = (p: Pending | null) => { pending.current = p; setConfirming(p); };
  // Files she found for you (files.ts): listed under her line with open / show buttons until you move on.
  const [found, setFoundState] = useState<FoundFile[] | null>(null);
  const foundRef = useRef(false);
  const foundTimer = useRef(0);
  const setFound = (f: FoundFile[] | null) => { foundRef.current = !!f; setFoundState(f); clearTimeout(foundTimer.current); };
  const [workWindows, setWorkWindowsState] = useState<WorkWindowPrompt | null>(null);
  const workWindowsRef = useRef<WorkWindowPrompt | null>(null);
  const setWorkWindows = (prompt: WorkWindowPrompt | null) => { workWindowsRef.current = prompt; setWorkWindowsState(prompt); };
  const [audioPicker, setAudioPickerState] = useState<AudioDevice[] | null>(null);
  const audioPickerRef = useRef<AudioDevice[] | null>(null);
  const setAudioPicker = (devices: AudioDevice[] | null) => { audioPickerRef.current = devices; setAudioPickerState(devices); };
  // A message about hurting yourself: a "find a helpline" button under her answer until you move on.
  const [helpline, setHelpline] = useState(false);
  const helplineRef = useRef(false);
  const showHelpline = (on: boolean) => { helplineRef.current = on; setHelpline(on); };
  // She asked "wanna play tag?" and is waiting for your answer. In a ref too, for sendText().
  const [inviting, setInviting] = useState(false);
  const inviteRef = useRef(false);
  const inviteTimer = useRef(0);
  const setInvite = (on: boolean) => { inviteRef.current = on; setInviting(on); clearTimeout(inviteTimer.current); };
  const [questOffer, setQuestOfferState] = useState<QuestOffer | null>(null);
  const questOfferRef = useRef<QuestOffer | null>(null);
  const questOfferTimer = useRef(0);
  const setQuestOffer = (offer: QuestOffer | null) => {
    questOfferRef.current = offer;
    setQuestOfferState(offer);
    clearTimeout(questOfferTimer.current);
    if (offer) questOfferTimer.current = window.setTimeout(() => {
      if (questOfferRef.current !== offer) return;
      questOfferRef.current = null;
      setQuestOfferState(null);
      setSaid('');
    }, 60_000);
  };
  const pendingPlanRef = useRef<PendingPlan | null>(null);
  const pendingPlanTimer = useRef(0);
  const setPendingPlan = (pending: PendingPlan | null) => {
    pendingPlanRef.current = pending;
    clearTimeout(pendingPlanTimer.current);
    if (pending) pendingPlanTimer.current = window.setTimeout(() => {
      if (pendingPlanRef.current !== pending) return;
      pendingPlanRef.current = null;
      if (pending.fallbackOffer?.outline && pending.fallbackOffer.steps) {
        setQuestOffer(pending.fallbackOffer);
        setSaid(projectPlanText({
          title: pending.fallbackOffer.title,
          outline: pending.fallbackOffer.outline,
          steps: pending.fallbackOffer.steps,
        }));
      } else {
        setSaid('');
      }
    }, 60_000);
  };
  // Her engines (src/brain/engines.ts): a local model through Ollama, a bigger one on Cloudflare with your own key,
  // and her own tiny chat-brain as the fallback when either can't be reached.
  const engines = useMemo(() => {
    const temp = () => REPLY_TEMP[s.settings.replies];
    return {
      local: new OllamaEngine(() => s.settings.localModel, (body) => desk.ollama(body), () => temp() + 0.2),
      cloudflare: new CloudflareEngine((input) => desk.cloudChat(input), () => temp() + 0.2, (input, onText) => desk.cloudChatStream(input, onText)),
      tiny: new TinyEngine(() => brain.ref.current, temp, () => tf.nextFrame()),
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // --- Speech ------------------------------------------------------------------------------------------------
  /**
   * Something she says on her own. Shows for a while (`ms`), or until you click it or press Esc (`sticky`, for
   * reminders). `force` shows it even while the chat is open (a reminder shouldn't wait). Clicking her bubble
   * answers it: the chat opens with her line already in the conversation.
   */
  const say = (line: string, { sticky = false, ms = 0, force = false } = {}) => {
    if (replying || (chatOpen && !force) || ((welcomingRef.current || offerRef.current) && !force)) return;
    clearTimeout(sayTimer.current);
    setSaid(line);
    herLine.current = line;
    speak(line);
    if (!sticky) sayTimer.current = window.setTimeout(() => { setSaid(''); herLine.current = ''; }, ms || 3500 + line.length * 60);
  };

  /** Drop the current conversation (her short-term memory of this chat). */
  const forgetChat = () => {
    setFound(null);
    setWorkWindows(null);
    setAudioPicker(null);
    talkRef.current++; // a reply still being written is abandoned
    history.current = [];
    herLine.current = '';
    lastChatAt.current = 0;
    setSaid('');
    setYouSaid('');
  };

  // --- Voice out ------------------------------------------------------------------------------------------
  // Her lines read aloud with a system voice (offline: macOS and Windows ship them). Off unless "Speak her replies"
  // is on, and never while quiet, hidden in a call app, or when a newer line replaces it.
  const voice = useRef<SpeechSynthesisVoice | null>(null);
  const pickVoice = () => {
    if (voice.current) return voice.current;
    const all = window.speechSynthesis?.getVoices() ?? [];
    const like = ['Samantha', 'Ava', 'Zoe', 'Allison', 'Karen', 'Tessa', 'Moira', 'Zira', 'Jenny', 'Aria'];
    voice.current = like.map((n) => all.find((v) => v.name.startsWith(n))).find(Boolean)
      ?? all.find((v) => v.lang.startsWith('en') && v.localService) ?? null;
    return voice.current;
  };
  const speak = (text: string) => {
    const synth = window.speechSynthesis;
    if (!synth || !s.settings.speak || !text || Date.now() < s.quietUntil || isQuietApp(s.app?.kind)) return;
    synth.cancel(); // her newest line wins
    const u = new SpeechSynthesisUtterance(text.replace(/…/g, '...'));
    const v = pickVoice();
    if (v) u.voice = v;
    u.rate = 1.05;
    u.pitch = 1.3; // a little higher: she's small
    synth.speak(u);
  };

  /** Answer with a line she already knows (actions, "what am i doing?"): typed out, spoken, kept in the chat. */
  /**
   * A reply given while her chat isn't open (you spoke, or the chat was closed meanwhile): it fades on its own
   * once there's been time to read it. With the chat open it stays: that bubble is your conversation.
   */
  const fadeLater = (text: string) => {
    clearTimeout(sayTimer.current);
    sayTimer.current = window.setTimeout(() => {
      if (latest.current.chatOpen || pending.current || inviteRef.current || questOfferRef.current || pendingPlanRef.current || foundRef.current || workWindowsRef.current || audioPickerRef.current || helplineRef.current) return; // you opened the chat, or she's asking yes/no
      setSaid('');
      setYouSaid('');
      herLine.current = '';
    }, 4000 + text.length * 60);
  };

    const closeChat = (giveBack = true) => {
      clearTimeout(chatCloseTimer.current);
      clearTimeout(sayTimer.current);
      setChatOpen(false);
      setDraft('');
      setSaid('');
      setYouSaid('');
      herLine.current = '';
      if (giveBack) desk.release();
    };

    const scheduleChatClose = () => {
      clearTimeout(chatCloseTimer.current);
      chatCloseTimer.current = window.setTimeout(() => {
        const l = latest.current;
        if (!l.chatOpen || l.draft.trim() || l.replying
          || pending.current || inviteRef.current || questOfferRef.current || pendingPlanRef.current
          || foundRef.current || workWindowsRef.current || audioPickerRef.current || helplineRef.current) return;
        closeChat();
      }, CHAT_IDLE_CLOSE_MS);
    };

  const answerDirectly = async (id: number, message: string | null, text: string, typewrite = true) => {
    speak(text);
    if (typewrite) {
      for (let i = 1; i <= text.length; i++) {
        if (id !== talkRef.current) return;
        setSaid(text.slice(0, i));
        await new Promise((r) => setTimeout(r, TYPE_MS));
      }
    } else {
      if (id !== talkRef.current) return;
      setSaid(text);
    }
    const turns = message ? [{ who: 'you' as const, text: message }] : [];
    history.current = [...history.current, ...turns, { who: 'mimi' as const, text }].slice(-8);
    if (!latest.current.chatOpen) fadeLater(text);
    lastChatAt.current = Date.now();
    setReplying(false);
    mimi.setBusy('reply', false);
    if (latest.current.chatOpen) scheduleChatClose();
    if (focusEndPending.current) window.setTimeout(() => act.current.showFocusEnd(), 100);
  };

  const saveQuest = (id: number, plan: Pick<ProjectPlan, 'title' | 'steps'> & Partial<Pick<ProjectPlan, 'outline'>>, message: string | null) => {
    const previous = memory.currentQuest();
    const quest = memory.startQuest(plan);
    if (!quest) return answerDirectly(id, message, "i couldn't make a useful quest with at least two small steps. try asking me again with a more specific goal.");
    saveMemory();
    stageRef.current?.react('hop', true);
    const paused = previous ? ` i paused "${previous.title}" so you can pick it up later.` : '';
    return answerDirectly(id, message, `quest started: ${quest.title}! first step: ${quest.steps[0].text}. tell me when you finish a step, or ask "what's next?"${paused}`);
  };

  const createQuest = async (id: number, title: string, message: string | null) => {
    const engine: Engine = engines[s.settings.brain] ?? engines.tiny;
    if (!engine.keep) {
      return answerDirectly(id, message, "i can't reliably make and save a quest with my little brain. switch to the local or cloud brain in Settings → Brain, then ask me again.");
    }
    try {
      await memoryReady.current;
      const request = `Make a quest for this project: ${title}`;
      const plan = await engine.keep(request, memory.openTodos().map((t) => t.text),
        memory.data.facts.map((f) => f.text), memory.currentQuest(), history.current);
      if (id !== talkRef.current) return;
      if (plan?.planning_question) {
        setPendingPlan({ request, autoTrack: true });
        return answerDirectly(id, message, `${plan.planning_question} tell me a little more and i'll make the quest.`);
      }
      if (plan?.planning) return saveQuest(id, plan.planning, message);
      if (!plan?.quest) {
        setPendingPlan({ request, autoTrack: true });
        return answerDirectly(id, message, "i couldn't make a clear set of steps yet. what's the main goal, and who is it for?");
      }
      return saveQuest(id, plan.quest, message);
    } catch (e) {
      if (id !== talkRef.current) return;
      const why = unreachable(e);
      setBrainNote(`quest planning failed: ${why}`);
      return answerDirectly(id, message, `i couldn't make that quest just now (${why}). your project isn't lost; try again in a moment.`);
    }
  };

  const planProject = async (id: number, message: string, request = message, fallbackOffer?: QuestOffer, autoTrack = false) => {
    const engine: Engine = engines[s.settings.brain] ?? engines.tiny;
    if (!engine.keep) {
      if (fallbackOffer) setQuestOffer(fallbackOffer);
      return answerDirectly(id, message, "i'd love to help plan it, but i need the local or cloud brain to make a useful outline. switch in Settings → Brain, then ask me again.");
    }
    try {
      await memoryReady.current;
      const result = await engine.keep(request, memory.openTodos().map((t) => t.text),
        memory.data.facts.map((f) => f.text), memory.currentQuest(), history.current);
      if (id !== talkRef.current) return;
      if (result?.planning_question) {
        setPendingPlan({ request, fallbackOffer, autoTrack });
        return answerDirectly(id, message, `${result.planning_question} tell me a little more and i'll make the outline.`);
      }
      if (autoTrack && result?.quest) {
        setPendingPlan(null);
        return saveQuest(id, result.quest, message);
      }
      if (!result?.planning) {
        setPendingPlan({ request, fallbackOffer, autoTrack });
        return answerDirectly(id, message, "i couldn't make a useful outline yet. what's the project's goal, and who is it for?");
      }
      const plan = result.planning;
      setPendingPlan(null);
      if (autoTrack) return saveQuest(id, plan, message);
      setQuestOffer(plan);
      return answerDirectly(id, message, projectPlanText(plan), false);
    } catch (e) {
      if (id !== talkRef.current) return;
      if (fallbackOffer) setQuestOffer(fallbackOffer);
      const why = unreachable(e);
      setBrainNote(`planning failed: ${why}`);
      return answerDirectly(id, message, `i couldn't plan that just now (${why}). your project isn't lost; try again in a moment.`);
    }
  };

  const revisePlan = (id: number, message: string, offer: QuestOffer) => {
    if (!offer.outline || !offer.steps) return;
    const request = [
      'Revise this proposed project plan using the requested changes. Keep useful details and return a complete updated outline and ordered tasks. This is not yet a request to track the plan.',
      `Title: ${offer.title}`,
      `Outline: ${offer.outline.join('; ')}`,
      `Tasks: ${offer.steps.join('; ')}`,
      `Requested change: ${message}`,
    ].join('\n');
    return planProject(id, message, request, offer);
  };

  const answerQuestCommand = (id: number, message: string, command: 'next' | 'pause' | 'resume') => {
    if (command === 'next') {
      const quest = memory.currentQuest();
      if (quest) {
        const index = quest.steps.findIndex((step) => step.doneAt === undefined);
        return answerDirectly(id, message, `quest: ${quest.title}. step ${index + 1} of ${quest.steps.length}: ${quest.steps[index].text}`);
      }
      const paused = memory.pausedQuest();
      if (paused) return answerDirectly(id, message, `your quest "${paused.title}" is paused. say "resume my quest" when you'd like to continue.`);
      const latest = memory.latestQuest();
      if (latest?.done !== undefined) return answerDirectly(id, message, `you finished the quest "${latest.title}"! nicely done.`);
      return answerDirectly(id, message, "we don't have a quest going yet. tell me what you're working on and i'll offer to make one.");
    }
    if (command === 'pause') {
      const quest = memory.pauseQuest();
      if (!quest) return answerDirectly(id, message, "there isn't an active quest to pause right now.");
      saveMemory();
      return answerDirectly(id, message, `paused "${quest.title}". your progress is safe; say "resume my quest" when you're ready.`);
    }
    const wasActive = memory.currentQuest();
    const quest = memory.resumeQuest();
    if (!quest) return answerDirectly(id, message, "there isn't a paused quest to resume yet.");
    if (wasActive) return answerDirectly(id, message, `we're already working on "${quest.title}".`);
    saveMemory();
    return answerDirectly(id, message, `back to "${quest.title}"! next up: ${quest.steps.find((step) => step.doneAt === undefined)?.text ?? 'your quest is complete'}.`);
  };

  const startWorkSession = async (id: number, message: string, target: string) => {
    const quest = memory.currentQuest();
    if (!quest) return answerDirectly(id, message, "we don't have an active quest to work from yet. tell me what you're working on and i'll offer to make one.");
    const match = memory.workStep(target);
    if (!match) return answerDirectly(id, message, `i couldn't match "${target}" to an unfinished step in "${quest.title}". try the quest name, "the next step", or the exact step.`);
    if (!s.settings.noticeWindows) {
      return answerDirectly(id, message, 'to find a window for a work session, first turn on “Find and switch app windows” in Settings → Privacy & memory. i only check window titles when you ask.');
    }
    stageRef.current?.react('look_around', true);
    const result = await desk.listAppWindows();
    if (id !== talkRef.current) return;
    if (!result.ok) return answerDirectly(id, message, `hmm, ${result.error ?? "i couldn't list app windows"}.`);
    const windows = result.windows ?? [];
    if (!windows.length) return answerDirectly(id, message, "i couldn't find any open app windows to use. open the app you need, then ask me again.");

    const saved = quest.workspace
      ? windows.filter((w) => w.appId === quest.workspace?.appId && w.title === quest.workspace?.title)
      : [];
    if (saved.length === 1) {
      const focused = await desk.focusAppWindow(saved[0].id);
      if (id !== talkRef.current) return;
      if (!focused.ok) return answerDirectly(id, message, `hmm, ${focused.error}.`);
      if (focused.windowSelected === false) return answerDirectly(id, message, `i brought the app forward, but macOS could not select the exact saved window: ${focused.error ?? 'check Accessibility permission in System Settings → Privacy & Security'}.`);
      stageRef.current?.react('nod', true);
      return answerDirectly(id, message, `ready! i've brought your saved work window forward. let's work on step ${match.index + 1}: ${match.step.text}`);
    }

    setWorkWindows({ questId: quest.id, stepIndex: match.index, stepText: match.step.text, windows });
    const note = quest.workspace ? "i couldn't find your saved window, so pick a replacement and i'll update the link." : `which window should i use for "${quest.title}"? i'll remember your choice for this quest.`;
    return answerDirectly(id, message, note);
  };

  const chooseWorkWindow = async (choice: AppWindow) => {
    const prompt = workWindowsRef.current;
    if (!prompt) return;
    setWorkWindows(null);
    const id = ++talkRef.current;
    setReplying(true);
    mimi.setBusy('reply', true);
    const focused = await desk.focusAppWindow(choice.id);
    if (id !== talkRef.current) return;
    if (!focused.ok) return answerDirectly(id, null, `hmm, ${focused.error ?? "i couldn't switch to that window"}.`);
    if (focused.windowSelected === false) return answerDirectly(id, null, `i brought the app forward, but macOS could not select the exact window: ${focused.error ?? 'check Accessibility permission in System Settings → Privacy & Security'}.`);
    if (!memory.setWorkspace(prompt.questId, choice)) {
      return answerDirectly(id, null, "i switched to that window, but i couldn't save it because this quest is no longer available.");
    }
    saveMemory();
    stageRef.current?.react('nod', true);
    const stored = memoryState.current.canSave ? "i'll remember it for this quest." : "i couldn't save the link because my memory file isn't writable.";
    return answerDirectly(id, null, `ready! let's work on step ${prompt.stepIndex + 1}: ${prompt.stepText} ${stored}`);
  };

  const cancelWorkWindow = () => {
    setWorkWindows(null);
    setSaid('');
    setYouSaid('');
    herLine.current = '';
  };

  /** Switch to a speaker or microphone chosen from Mimi's bubble picker (by click or typed follow-up). */
  const chooseAudioDevice = async (device: AudioDevice, userMessage: string | null = null) => {
    setAudioPicker(null);
    const id = ++talkRef.current;
    setReplying(true);
    mimi.setBusy('reply', true);
    if (device.isDefault) {
      stageRef.current?.react('nod', true);
      return answerDirectly(id, userMessage, `you're already using ${device.name}!`);
    }
    const r = await desk.switchAudioDevice(device.id);
    if (id !== talkRef.current) return;
    if (!r.ok) {
      stageRef.current?.react('look_around', true);
      return answerDirectly(id, userMessage, r.openedSettings ? (r.error ?? 'opened sound settings for you.') : `hmm, ${r.error ?? "i couldn't switch audio devices"}.`);
    }
    stageRef.current?.react('nod', true);
    const label = device.kind === 'input' ? 'microphone' : 'speakers';
    return answerDirectly(id, userMessage, `switched ${label} to ${device.name}!`);
  };

  const cancelAudioPicker = () => {
    setAudioPicker(null);
    setSaid('');
    setYouSaid('');
    herLine.current = '';
  };

  /** Handle speaker/mic status and switching — including vague requests (auto-toggle for 2, picker for 3+ or ambiguous). */
  const handleAudioAction = async (id: number, message: string, a: Action, alsoSaid: string[] = []) => {
    stageRef.current?.react('look_around', true);
    const listed = await desk.listAudioDevices();
    if (id !== talkRef.current) return;
    if (!listed.ok) {
      return answerDirectly(id, message, [`hmm, ${listed.error ?? "i couldn't check your audio devices"}.`, ...alsoSaid].join(' '));
    }
    const devices = listed.devices ?? [];
    if (a.type === 'audio_info') {
      stageRef.current?.react('nod', true);
      return answerDirectly(id, message, [audioInfoLine(devices, a.target), ...alsoSaid].join(' '));
    }
    const kind = a.type === 'switch_speaker' ? 'output' : a.type === 'switch_mic' ? 'input' : 'any';
    const res = resolveAudioSwitch(devices, kind, a.target);
    if (res.mode === 'say') {
      stageRef.current?.react('nod', true);
      return answerDirectly(id, message, [res.text, ...alsoSaid].join(' '));
    }
    if (res.mode === 'pick') {
      setAudioPicker(res.devices);
      return answerDirectly(id, message, [res.prompt, ...alsoSaid].join(' '));
    }
    const switched = await desk.switchAudioDevice(res.device.id);
    if (id !== talkRef.current) return;
    if (!switched.ok) {
      stageRef.current?.react('look_around', true);
      const errText = switched.openedSettings
        ? (switched.error ?? 'opened sound settings for you.')
        : `hmm, ${switched.error ?? "i couldn't switch audio devices"}.`;
      return answerDirectly(id, message, [errText, ...alsoSaid].join(' '));
    }
    stageRef.current?.react('nod', true);
    const label = res.device.kind === 'input' ? 'microphone' : 'speakers';
    return answerDirectly(id, message, [`switched ${label} to ${res.device.name}!`, ...alsoSaid].join(' '));
  };

  const chooseQuest = (yes: boolean) => {
    const offer = questOfferRef.current;
    if (!offer) return;
    setQuestOffer(null);
    const id = ++talkRef.current;
    const message = yes ? 'yes' : 'no';
    setReplying(true);
    mimi.setBusy('reply', true);
    if (yes) return offer.steps ? saveQuest(id, { title: offer.title, steps: offer.steps, outline: offer.outline }, message) : createQuest(id, offer.title, message);
    return answerDirectly(id, message, offer.steps ? "no pressure. the outline will be here if you need it." : 'no pressure. tell me whenever you want to make it a quest.');
  };

  // --- Hands ------------------------------------------------------------------------------------------------
  /** Do it (main checks it again), and say how it went. */
  const runAction = async (id: number, a: Action, url?: string) => {
    if (a.type === 'open_app' && !a.incognito && s.settings.noticeWindows) {
      const listed = await desk.listAppWindows();
      if (id !== talkRef.current) return '';
      if (!listed.ok) return `hmm, ${listed.error ?? "i couldn't list app windows"}.`;
      const window = matchingAppWindow(a.target ?? '', listed.windows ?? []);
      if (window) {
        const focused = await desk.focusAppWindow(window.id);
        if (id !== talkRef.current) return '';
        if (!focused.ok) return `hmm, ${focused.error ?? "i couldn't switch to that window"}.`;
        if (focused.windowSelected === false) return `i brought the app forward, but macOS could not select the exact window: ${focused.error ?? 'check Accessibility permission in System Settings → Privacy & Security'}.`;
        stageRef.current?.react('nod', true);
        return 'switched to the matching open window.';
      }
    }
    const r = await desk.act({ ...a, url });
    if (id !== talkRef.current) return '';
    const info = r.info && typeof r.info === 'object' ? (r.info as Record<string, unknown>) : {};
    if (a.type === 'music_reaction' && r.ok && info.playing === true) stageRef.current?.dance();
    else stageRef.current?.react(r.ok && a.type !== 'music_reaction' ? 'nod' : 'look_around', true);
    if (!r.ok) return info.notOpen ? `${a.target} isn't open.` : `hmm, ${r.error}.`;
    return resultLine(a, info) || doingLine(a) || 'done!';
  };
  /** Sleep and the trash: asked every time, saying what it means. `say` instead when there is nothing to ask. */
  const askFirst = async (a: Action): Promise<{ ask: string } | { say: string }> => {
    if (a.type === 'sleep') return { ask: 'put your computer to sleep now?' };
    const r = await desk.act({ type: 'trash_count' });
    if (!r.ok) return { say: `hmm, ${r.error}.` };
    const n = Number((r.info as { count?: number } | undefined)?.count) || 0;
    if (!n) return { say: 'your trash is already empty!' };
    return { ask: `empty the trash? ${n === 1 ? 'the 1 thing' : `all ${n} things`} in it will be gone for good.` };
  };
  const batteryLine = async () => {
    const nav = navigator as Navigator & { getBattery?: () => Promise<{ level: number; charging: boolean }> };
    if (!nav.getBattery) return "i can't see your battery from here.";
    const b = await nav.getBattery();
    const pct = Math.round(b.level * 100);
    return `you're at ${pct}%${b.charging ? ' and charging.' : pct < 20 ? '. maybe plug in soon?' : '.'}`;
  };
  /** A command from you: battery answered, harmless things done, a new app or website asked about first. */
  const doAction = async (id: number, message: string, a: Action, alsoSaid: string[] = []) => {
    if (a.type === 'find_file') return findFor(id, message, a.target ?? message);
    if (a.type === 'switch_speaker' || a.type === 'switch_mic' || a.type === 'switch_audio' || a.type === 'audio_info') {
      return handleAudioAction(id, message, a, alsoSaid);
    }
    const folder = a.type === 'open_app' && a.target ? folderRequest(`open ${a.target}`) : null; // her model said "open the mimi folder" as an app
    if (folder) return openFolder(id, message, folder);
    let text: string;
    if (a.type === 'battery') text = await batteryLine();
    else if (askEveryTime(a)) {
      const q = await askFirst(a);
      if ('ask' in q) { ask({ a, key: null }); text = q.ask; } else text = q.say;
    } else {
      const url = a.type === 'open_website' ? siteUrl(a.target!) ?? undefined
        : a.type === 'web_search' ? `https://duckduckgo.com/?q=${encodeURIComponent(a.target!)}` : undefined;
      const key = permissionKey(a);
      if (a.type === 'open_website' && !url) text = `hmm, which website do you mean by "${a.target}"?`;
      else if (key && !s.settings.allowed.includes(key)) { ask({ a, url, key }); text = askLine(a); }
      else text = await runAction(id, a, url);
    }
    if (id !== talkRef.current) return;
    await answerDirectly(id, message, [text, ...alsoSaid].filter(Boolean).join(' '));
  };
  /**
   * "find the invoice i made last week": your words → a search (files.ts fileQuery) → main searches your home folder
   * → up to 5 files in her bubble. Her conversation only gets "found 3!", never the file names (they'd go to her
   * language model, maybe online, with your next message).
   */
  const findFor = async (id: number, message: string, description: string) => {
    const q = fileQuery(description);
    if (!q) return answerDirectly(id, message, 'what should i look for? a name, or a word from inside it.');
    stageRef.current?.react('look_around', true);
    const r = await desk.findFiles(q);
    if (id !== talkRef.current) return; // you moved on
    if (r.error) return answerDirectly(id, message, `hmm, i couldn't search: ${r.error}.`);
    if (r.off) return answerDirectly(id, message, desk.platform === 'win32'
      ? "i can't search: Windows Search indexing is turned off."
      : "i can't search: spotlight isn't indexing your mac. it's in system settings → spotlight.");
    const list = r.files ?? [];
    setFound(list.length ? list : null);
    stageRef.current?.react(list.length ? 'nod' : 'look_around', true);
    await answerDirectly(id, message, foundLine(q, list, r.total ?? list.length));
    if (list.length) keepFound();
  };
  /** With the chat closed, a list stays a while so you can click it, then goes (with the chat open: until you move on). */
  const keepFound = () => {
    if (latest.current.chatOpen) return;
    foundTimer.current = window.setTimeout(() => {
      if (latest.current.chatOpen) return;
      setFound(null);
      setSaid('');
      setYouSaid('');
      herLine.current = '';
    }, 45_000);
  };
  /**
   * "open downloads" opens it; "open my mimi folder" looks for folders called that: exactly one → opened, several or
   * only similar ones → listed ("which one?"), none → she says so.
   */
  const openFolder = async (id: number, message: string, req: NonNullable<ReturnType<typeof folderRequest>>) => {
    if ('known' in req) {
      const r = await desk.openKnownFolder(req.known);
      stageRef.current?.react(r.ok ? 'nod' : 'look_around', true);
      return answerDirectly(id, message, r.ok ? `opening your ${req.known === 'home' ? 'home folder' : req.known}!` : `hmm, ${r.error}.`);
    }
    stageRef.current?.react('look_around', true);
    const r = await desk.findFiles({ words: [req.name], kind: 'folder', from: null, to: null });
    if (id !== talkRef.current) return;
    if (r.error) return answerDirectly(id, message, `hmm, i couldn't search: ${r.error}.`);
    if (r.off) return answerDirectly(id, message, desk.platform === 'win32'
      ? "i can't search: Windows Search indexing is turned off."
      : "i can't search: spotlight isn't indexing your mac. it's in system settings → spotlight.");
    const list = r.files ?? [];
    const exact = list.flatMap((f, i) => (f.name.toLowerCase() === req.name.toLowerCase() ? [i] : []));
    if (exact.length === 1) {
      const o = await desk.openFile(exact[0], 'open');
      stageRef.current?.react(o.ok ? 'nod' : 'look_around', true);
      return answerDirectly(id, message, o.ok ? `opening ${list[exact[0]].name}!` : `hmm, ${o.error}.`);
    }
    if (!list.length) return answerDirectly(id, message, `i couldn't find a folder called "${req.name}".`);
    setFound(list);
    await answerDirectly(id, message, exact.length ? `you have ${exact.length > 4 ? 'a few' : exact.length} folders called "${req.name}". which one?` : `no folder called exactly "${req.name}", but these are close:`);
    keepFound();
  };
  /** A button on one of the files she found. */
  const openFound = async (n: number, how: 'open' | 'show') => {
    const r = await desk.openFile(n, how);
    if (!r.ok) say(`hmm, ${r.error ?? "that didn't work"}.`, { force: true });
    else if (r.shown && how === 'open') say("that one's a program, so i showed you where it is instead.", { force: true });
  };

  // --- Hard moments (care.ts) ---------------------------------------------------------------------------------
  /**
   * You said you might hurt yourself: her fixed, gentle answer with a helpline button, and for a while she's
   * gentle (her brain is told so; no chatter, games or time-of-day lines). `fromReply`: her brain refused instead.
   */
  const careFor = async (id: number, message: string, fromReply = false) => {
    s.gentleUntil = Date.now() + GENTLE_MS;
    if (tag.playing) endGame();
    if (inviteRef.current) setInvite(false);
    stageRef.current?.express(null);
    stageRef.current?.react('settle', true);
    showHelpline(true);
    if (fromReply) setReplying(false);
    await answerDirectly(id, message, CRISIS_LINE);
  };
  const openHelpline = async () => {
    const r = await desk.act({ type: 'open_website', target: 'findahelpline.com', url: HELPLINE_URL });
    if (!r.ok) say(`hmm, ${r.error}. it's findahelpline.com`, { force: true, sticky: true });
  };
  /** Insulted: hurt but kind. She backs off a little; the third in a row and she's quiet for a few minutes. */
  const hurtBy = async (id: number, message: string, level: 1 | 2) => {
    const now = Date.now();
    s.insults = now - s.lastInsult < INSULT_STREAK_MS ? s.insults + 1 : 1;
    if (level === 2) s.insults = Math.max(s.insults, 2); // a hateful one skips the first "ouch"
    s.lastInsult = now;
    mimi.notice({ type: 'hurt' });
    life.feel('hurt');
    const n = s.insults;
    await answerDirectly(id, message, hurtLine(n));
    if (n >= QUIET_AFTER) {
      s.quietUntil = Math.max(s.quietUntil, now + QUIET_MS);
      s.insults = 0;
      closeChat();
    } else if (n >= 2) act.current.doActs([{ move: 'give_space' }]);
  };

  /** Your answer to "want me to open …?": yes remembers it (no more asking for that app or site). */
  const confirm = async (yes: boolean, message: string | null = null) => {
    const p = pending.current;
    ask(null);
    if (!p) return;
    const id = ++talkRef.current;
    setReplying(true);
    let text = askEveryTime(p.a) ? 'okay, leaving it.' : "okay, i won't.";
    if (yes && p.a.type === 'sleep') {
      // Say goodnight first: once the computer sleeps, nothing more gets said.
      await answerDirectly(id, message, resultLine(p.a));
      await new Promise((r) => setTimeout(r, 1500));
      const r = await desk.act(p.a);
      if (!r.ok) say(`hmm, ${r.error}.`, { force: true });
      return;
    }
    if (yes) {
      if (p.key) desk.allow(p.key);
      text = await runAction(id, p.a, p.url);
    }
    if (id !== talkRef.current) return;
    await answerDirectly(id, message, text);
  };

  /** "Quiet for 1 hour" is on: no starting conversations, no wandering or flying over. Your reminders still show. */
  const quiet = () => Date.now() < s.quietUntil;

  // Keep the fun mostly physical; rare quips only appear when no conversation or other prompt needs the bubble.
  const maybeSillyLine = (lines: string[]) => {
    const now = Date.now();
    if (now - s.sillyAt < SILLY_LINE_COOLDOWN_MS || Math.random() >= SILLY_LINE_CHANCE
      || quiet() || now < s.gentleUntil || s.hidden || s.locked || isQuietApp(s.app?.kind)
      || chatOpen || replying || !!said || !!herLine.current
      || welcomingRef.current || !!offerRef.current || !!pending.current || inviteRef.current || !!questOfferRef.current || !!pendingPlanRef.current
      || foundRef.current || helplineRef.current || now - s.lastTalkAt < 12_000) return;
    s.sillyAt = now;
    say(pick(lines), { ms: 4600 });
  };

  /** Her current inner state, for her brain. */
  const innerState = () => {
    const mood = mimi.moodView;
    const thought = life.thought();
    return {
      mood: mood?.mood ?? { energy: 0.6, happiness: 0.6, patience: 1 },
      moodWord: mood ? moodWord(mood.mood, mood.asleep) : 'calm',
      asleep: !!mood?.asleep,
      drives: thought.drives,
      doing: thought.action === 'busy' || thought.action === 'nap' ? undefined : ACTION_WORDS[thought.action],
      youBusy: s.focus > 0.45,
      gentle: Date.now() < s.gentleUntil,
      stayPut: s.settings.stayPut || quiet(),
      app: appNote(s.app) || undefined,
      now: new Date(),
    };
  };

  const openChat = () => {
    clearTimeout(chatCloseTimer.current);
    clearTimeout(sayTimer.current);
    if (Date.now() - lastChatAt.current > FORGET_CHAT_MS) {
      history.current = [];
      setSaid('');
      setYouSaid('');
    }
    // Answering something she said by herself: it becomes part of the conversation.
    if (herLine.current) {
      history.current = [...history.current, { who: 'mimi' as const, text: herLine.current }].slice(-8);
      setSaid(herLine.current);
      herLine.current = '';
    }
    const lastUserMessage = [...history.current].reverse().find((turn) => turn.who === 'you');
    const lastReply = [...history.current].reverse().find((turn) => turn.who === 'mimi');
    setYouSaid(lastUserMessage?.text ?? '');
    setSaid(lastReply?.text ?? '');
    lastChatAt.current = Date.now();
    s.lastTalkAt = Date.now();
    setChatOpen(true);
    scheduleChatClose();
    desk.focus(); // take the keyboard (she's otherwise a window that never has focus)
    setTimeout(() => inputRef.current?.focus(), 60);
  };

  const send = (e: FormEvent) => {
    e.preventDefault();
    sendText(draft.trim());
  };

  /** A message from you, typed or spoken: the same path either way (hands, memory, chat). */
  const sendText = async (message: string) => {
    if (!message || replying) return;
    setYouSaid(message);
    clearTimeout(chatCloseTimer.current);
    clearTimeout(sayTimer.current); // a new message: whatever was about to fade is replaced anyway
    const id = ++talkRef.current;
    // Ears + mood + body react at once, exactly like on the website; then her brain answers.
    // A hard message (care.ts) gets no cheerful ear-and-hop reaction first.
    const crisis = inCrisis(message), rude = crisis ? 0 : insultLevel(message);
    if (!crisis && !rude) {
      const h = mimi.hear(message);
      mimi.notice({ type: 'heard', intent: h?.intent ?? 'other' }, h?.reaction, null);
      s.insults = 0; // a kind word in between: the count of insults in a row starts over
    }
    life.feel('heard');
    setDraft('');
    setSaid('');
    setBrainNote('');
    setReplying(true);
    mimi.setBusy('reply', true); // eyes pulse while she thinks
    s.lastTalkAt = Date.now();
    window.speechSynthesis?.cancel();
    // Answering "want me to open …?" by typing instead of clicking.
    if (pending.current) {
      if (/^(yes|yeah|yep|sure|ok|okay|go ahead|do it|please)\b/i.test(message)) { talkRef.current--; return confirm(true, message); }
      if (/^(no|nope|nah|dont|don't|cancel|never ?mind)\b/i.test(message)) { talkRef.current--; return confirm(false, message); }
      ask(null); // you moved on: the question is dropped
    }
    if (questOfferRef.current && !pendingPlanRef.current) {
      const offer = questOfferRef.current;
      if (/^(yes|yeah|yep|sure|ok|okay|go ahead|do it|do that|please|track (?:it|them|these steps)|make it a quest)\b/i.test(message)) {
        setQuestOffer(null);
        return offer.steps ? saveQuest(id, { title: offer.title, steps: offer.steps, outline: offer.outline }, message) : createQuest(id, offer.title, message);
      }
      if (/^(no|nope|nah|not now|later|maybe later|dont|don't|cancel)\b/i.test(message)) {
        setQuestOffer(null);
        return answerDirectly(id, message, offer.steps ? "no pressure. the outline will be here if you need it." : 'no pressure. tell me whenever you want to make it a quest.');
      }
      if (offer.outline && offer.steps && planRevisionRequest(message)) return revisePlan(id, message, offer);
      setQuestOffer(null); // a different message means they moved on
    }
    // Answering "wanna play tag?" by typing (or saying) it.
    if (inviteRef.current) {
      setInvite(false);
      if (/^(yes|yeah|yep|sure|ok|okay|lets go|let's go|why not|please)\b/i.test(message)) return playYes(id, message);
      if (/^(no|nope|nah|not now|later|maybe later|im busy|i'm busy)\b/i.test(message)) return answerDirectly(id, message, 'okay, maybe later!');
    }
    // Answering Mimi's audio device picker by typing a number ("2") or a device hint ("monitor", "hp", "cancel").
    if (audioPickerRef.current) {
      const devices = audioPickerRef.current;
      if (/^(no|nope|nah|cancel|never ?mind|stop)$/i.test(message.trim())) {
        setAudioPicker(null);
        return answerDirectly(id, message, 'okay, leaving your audio as is!');
      }
      const picked = pickAudioFromText(devices, message);
      if (picked) { talkRef.current--; return chooseAudioDevice(picked, message); }
      setAudioPicker(null); // they moved on to something else
    }
    setFound(null); // a new message: the last list of files goes
    setWorkWindows(null);
    setAudioPicker(null);
    showHelpline(false);
    // Hard moments first, whatever brain is picked (care.ts): code answers, the same every time.
    if (crisis) {
      setPendingPlan(null);
      setQuestOffer(null);
      return careFor(id, message);
    }
    if (rude) {
      setPendingPlan(null);
      setQuestOffer(null);
      return hurtBy(id, message, rude);
    }
    if (focusSessionStopRequest(message)) {
      const result = await desk.endFocusSession();
      return answerDirectly(id, message, result.ok ? 'okay, focus session ended. you can ask me to start another whenever you like.' : `i couldn't end a focus session: ${result.error ?? 'please try again.'}`);
    }
    const focusMinutes = focusSessionMinutes(message);
    if (focusMinutes !== null) {
      const result = await desk.focusFor(focusMinutes);
      if (!result.ok) return answerDirectly(id, message, `i couldn't start a focus session: ${result.error ?? 'please try again.'}`);
      const duration = focusMinutes % 60 === 0
        ? `${focusMinutes / 60} ${focusMinutes === 60 ? 'hour' : 'hours'}`
        : `${focusMinutes} minutes`;
      return answerDirectly(id, message, `got it. i'll keep quiet for ${duration} while you focus. reminders will still come through, and i'll let you know when time's up.`);
    }
    const questAction = questCommand(message);
    if (questAction) {
      setPendingPlan(null);
      await memoryReady.current;
      return answerQuestCommand(id, message, questAction);
    }
    if (pendingPlanRef.current) {
      const pending = pendingPlanRef.current;
      setPendingPlan(null);
      if (/^(cancel|never ?mind|not now|forget it|stop)$/i.test(message.trim())) {
        if (pending.fallbackOffer) {
          setQuestOffer(pending.fallbackOffer);
          return answerDirectly(id, message, `okay, the earlier plan is unchanged.\n\n${projectPlanText({
            title: pending.fallbackOffer.title,
            outline: pending.fallbackOffer.outline ?? [],
            steps: pending.fallbackOffer.steps ?? [],
          })}`, false);
        }
        return answerDirectly(id, message, "okay, i won't guess at the plan. tell me whenever you're ready.");
      }
      return planProject(id, message, `${pending.request}\nAdditional details from the user: ${message}`, pending.fallbackOffer, pending.autoTrack);
    }
    const workTarget = workSessionRequest(message);
    if (workTarget) {
      await memoryReady.current;
      return startWorkSession(id, message, workTarget);
    }
    if (Date.now() >= s.gentleUntil && planningRequest(message)) return planProject(id, message);
    const project = Date.now() >= s.gentleUntil ? workProject(message) : null;
    if (project) {
      await memoryReady.current;
      const current = memory.currentQuest();
      setQuestOffer({ title: project });
      const switchNote = current ? ` i'll pause "${current.title}" so you can pick it up later.` : '';
      return answerDirectly(id, message, `want me to break "${project}" into a few small steps and keep track of your progress?${switchNote}`);
    }
    // "what can you do?": from her real list of actions (help.ts), never made up by a model.
    if (asksForHelp(message)) {
      stageRef.current?.react('wave', true);
      return answerDirectly(id, message, helpLine(s.settings.brain !== 'tiny'));
    }
    // "find my resume pdf", "where's the logo file?": her file search, matched by code (files.ts fileRequest).
    const folder = folderRequest(message); // "open downloads", "open my mimi folder"
    if (folder) return openFolder(id, message, folder);
    const lookFor = fileRequest(message);
    if (lookFor) return findFor(id, message, lookFor);
    // "let's play!" / "wanna play tag?": before the fixed commands, which would read a lone "play" as music.
    if (asksToPlay(message)) return playYes(id, message);
    // Fixed commands ("pause", "skip this song", "louder", battery): code, instant, no model needed.
    const quick = quickCommand(message);
    if (quick) return doAction(id, message, quick);
    const privateWindow = privateBrowserRequest(message);
    if (privateWindow) return doAction(id, message, privateWindow);
    const appRequest = appOpenRequest(message);
    if (appRequest) return doAction(id, message, appRequest);
    // "what time is it?" / "what's the date?": her computer's clock, answered directly (moments.ts answerClock).
    const clock = answerClock(message);
    if (clock) {
      stageRef.current?.react('nod', true);
      return answerDirectly(id, message, clock);
    }
    // "what am i doing?" with a known app: a plain fact, answered directly (see apps.ts asksWhatImDoing).
    if (s.app && asksWhatImDoing(message)) {
      stageRef.current?.react('nod', true);
      return answerDirectly(id, message, answerWhatImDoing(s.app, message));
    }
    const picked: Engine = engines[s.settings.brain] ?? engines.tiny;
    let whyNot = ''; // why the brain you picked couldn't answer, for the note under the chat
    await memoryReady.current; // her memory must be loaded before she keeps (or reads) anything
    // 1. Anything worth keeping? (name, facts, reminder, note, to-do…) Done before she answers, so her reply only
    //    confirms what was really saved. Engines that can't (her tiny brain) keep nothing.
    let keptItems: Kept[] = [];
    let action: Action | null = null;
    let actionQuestion: string | null = null;
    let couldKeep = !!picked.keep;
    // Plain chat ("what should i cook?") doesn't wait for the keep step: it runs alongside her reply (below) and
    // only keeps facts. Anything she might confirm or do waits for it first (keeper.ts mustKeepFirst).
    const keepFirst = mustKeepFirst(message);
    if (picked.keep && keepFirst) {
      try {
        const found = await picked.keep(message, memory.openTodos().map((t) => t.text), memory.data.facts.map((f) => f.text), memory.currentQuest(), history.current);
        if (found) {
          keptItems = memory.apply(found, new Date(), message);
          if (keptItems.length) saveMemory();
          const questEvent = keptItems.find((item) => item.questEvent)?.questEvent;
          if (questEvent) {
            stageRef.current?.react('hop', true);
            floatHearts(flight.x, flight.y - s.size * 0.4, stageRef.current?.pixelSize() ?? 0, questEvent === 'complete' ? 4 : 2);
          }
          action = found.action ?? null; // "open figma", "search for …": her hands, below
          actionQuestion = found.action_question ?? null;
          // Only what you actually asked for (actions.ts askedFor): "what time is it?" is not a battery check.
          if (action && !askedFor(action, message, history.current.filter((turn) => turn.who === 'you').map((turn) => turn.text))) action = null;
        }
      } catch (e) {
        couldKeep = false; // her model can't be reached: she'll answer with her own brain below, and keep nothing
        whyNot = unreachable(e);
      }
    }
    // Asked to remember / remind / note something, but nothing could be kept: say so, don't pretend.
    const cantKeepNote = !couldKeep && looksLikeKeeping(message)
      ? picked !== engines.tiny
        ? `nothing was saved: ${whyNot || 'her brain couldn\'t be reached'} (her little brain can't keep reminders or notes)`
        : 'nothing was saved: her little brain can\'t keep reminders or notes. Settings → Brain'
      : '';
    if (id !== talkRef.current) return;
    // A command: she does it (or asks first) and says so; no chatty model reply needed. Anything kept from the
    // same message is confirmed too ("on it! opening spotify. okay! i'll remind you at …").
    if (action) return doAction(id, message, action, keptItems.map((k) => k.confirm));
    if (actionQuestion) return answerDirectly(id, message, maskSwears(actionQuestion));
    // 2. Her answer, knowing what she remembers and what she just kept.
    const req = {
      history: history.current,
      message,
      state: innerState(),
      memory: memory.promptNote(),
      kept: keptItems.map((k) => k.said),
      onText: (soFar: string) => { if (id === talkRef.current) setSaid(looksLikeRefusal(soFar) || offIdentity(soFar) ? '…' : maskSwears(soFar)); }, // replaced at the end
    };
    let reply: Reply;
    try {
      try {
        const replying = picked.reply(req); // asked first, so a local model (one request at a time) answers first
        if (picked.keep && !keepFirst) {
          picked.keep(message, memory.openTodos().map((t) => t.text), memory.data.facts.map((f) => f.text), memory.currentQuest())
            .then((found) => {
              if (!found) return;
              if (memory.apply(quietPart(found), new Date(), message).length) saveMemory();
            })
            .catch(() => {}); // can't be reached: her reply's own error says so; nothing was promised
        }
        reply = await replying;
      } catch (e) {
        if (picked === engines.tiny) throw new Error('no brain', { cause: e });
        reply = await engines.tiny.reply(req); // her model can't be reached: her own brain answers instead
        if (id === talkRef.current) setBrainNote(`her own little brain (${unreachable(e)})`);
      }
      if (id !== talkRef.current) return;
      mimi.setBusy('reply', false);
      if (cantKeepNote) setBrainNote(cantKeepNote); // more useful than "which brain answered"
      act.current.doActs(reply.acts);
      // If something was kept but the model only gestured (or said nothing), she confirms it herself: you should
      // never have to guess whether a reminder was really set.
      const confirmation = keptItems.map((k) => k.confirm).join(' ');
      // Every brain's words go through care.ts: no swearing, no out-of-character refusals; one about self-harm
      // becomes her crisis answer with the helpline button.
      const safe = reply.text && reply.text !== '…' ? safeReply(reply.text) : null;
      if (safe?.crisis) { mimi.setBusy('reply', false); return careFor(id, message, true); }
      const own = safe ? offIdentity(safe.text) ?? safe.text : null; // never "a stone robot" or "a mascot" (identity.ts)
      const text = (own ?? confirmation) || (reply.acts.length ? '' : '…');
      if (!text) { // she only moved; nothing to say in the bubble
        setSaid('');
        return;
      }
      speak(text);
      if (reply.engine !== engines.tiny.name && !reply.streamed) {
        for (let i = 1; i <= text.length; i++) { // a model answers all at once: she types it out
          if (id !== talkRef.current) return;
          setSaid(text.slice(0, i));
          await new Promise((r) => setTimeout(r, TYPE_MS));
        }
      }
      setSaid(text);
      history.current = [...history.current, { who: 'you' as const, text: message }, { who: 'mimi' as const, text }].slice(-8);
      if (!latest.current.chatOpen) fadeLater(text);
      lastChatAt.current = Date.now();
    } catch {
      if (id === talkRef.current) setSaid('…my brain is still waking up. try again in a moment?');
    } finally {
      if (id === talkRef.current) {
        setReplying(false);
        if (latest.current.chatOpen) scheduleChatClose();
        if (focusEndPending.current) window.setTimeout(() => act.current.showFocusEnd(), 100);
      }
      mimi.setBusy('reply', false);
    }
  };

  /** Her body plays what her brain chose (only real clips and moves get this far: persona.ts filters them). */
  const doActs = (acts: BodyAct[]) => {
    const st = stageRef.current;
    for (const a of acts) {
      if ('clip' in a) st?.react(a.clip, true);
      else if ('express' in a) st?.express(a.express, 1800);
      else if (s.settings.stayPut || quiet()) continue; // staying put or quiet: her brain may gesture, but she doesn't fly off
      else if (a.move === 'come_closer') { obey(10_000); flight.goTo(...besideCursor(), 520 * s.speed); }
      else if (a.move === 'give_space') {
        obey(10_000);
        const x = s.cursor.x < innerWidth / 2 ? innerWidth - s.pad : s.pad;
        flight.goTo(x, innerHeight - s.pad, 420 * s.speed);
      } else if (a.move === 'explore') {
        obey(8_000);
        const spot = life.exploreSpot(innerWidth, innerHeight, s.pad, s.settings.edges);
        flight.goTo(spot.x, spot.y, 420 * s.speed);
      }
    }
  };

  // --- Play (play.ts) -----------------------------------------------------------------------------------------
  /** Start a game of tag; she's it first. Asked for, so it also works while she's staying put or quiet. */
  const startGame = () => {
    petting.stop();
    setInvite(false);
    tag.start('mimi', Date.now());
    stageRef.current?.react('hop', true);
    s.wakeLoop();
  };
  /** Yes to a game (you asked, or you said yes to her): she says so, the chat closes, the chase begins. */
  const playYes = async (id: number, message: string | null) => {
    stageRef.current?.express('happy', 1500);
    await answerDirectly(id, message, pick(["yay! i'm it. run!", "okay! i'm it first. ready? go!", "tag! i'll count to one… run!"]));
    if (id !== talkRef.current) return; // you said something else meanwhile
    if (latest.current.chatOpen) closeChat();
    startGame();
  };
  /** Your answer to her invitation, from its buttons. */
  const answerInvite = (yes: boolean) => {
    setInvite(false);
    const id = ++talkRef.current;
    setReplying(true);
    if (yes) playYes(id, null);
    else answerDirectly(id, null, 'okay, maybe later!');
  };
  /** She asks you to play (her company drive is high, you're around but not busy; see wantsToPlay). */
  const invite = () => {
    invited(Date.now());
    s.lastTalkAt = Date.now();
    stageRef.current?.react('ear_wiggle', true);
    say("hey… wanna play tag?", { ms: 30_000 });
    setInvite(true);
    inviteTimer.current = window.setTimeout(() => setInvite(false), 30_000); // no answer: she lets it go
  };
  /** The game ends. `line`: what she says about it (nothing when you're busy: she just stops). */
  const endGame = (line = '') => {
    if (!tag.playing && !line) return;
    tag.stop();
    mimi.notice({ type: 'played' }); // her mind: happy, a bit tired, a hop
    life.feel('played');
    s.lastTalkAt = Date.now();
    if (flight.mode === 'fly') flight.goTo(flight.x, flight.y); // stop right there
    if (line) say(line, { force: true });
  };
  /** Something happened in the game (each frame's step from play.ts). */
  const onTag = (step: TagStep) => {
    if (step.go) flight.goTo(step.go.x, step.go.y, step.go.speed * s.speed);
    const st = stageRef.current;
    if (step.event === 'caught_you') {
      st?.react('hop', true);
      st?.express('happy', 1500);
      if (tag.playing) say(pick(["got you! you're it!", "tag! you're it now!", "hehe, got you! your turn!"]), { force: true });
      else endGame('got you! good game!');
    }
    if (step.event === 'gave_up') endGame("you're too fast for me! good game!");
    if (step.event === 'got_away') endGame('too slow! i win. good game!');
  };
  /** You clicked her: while you're it, that's a tag, not "open the chat". */
  const tagHer = () => {
    if (!tag.tagged(Date.now())) return false;
    const st = stageRef.current;
    st?.express('wide', 700);
    st?.react('ear_wiggle', true);
    if (tag.playing) say(pick(["eek! okay, i'm it!", "aw, you got me! my turn!"]), { force: true });
    else endGame('you got me! good game!');
    return true;
  };
  /** Is this point over her head? Measured on her canvas: her head (ears included) is about half its width, from a
   *  third of its height above her centre down to just below it. */
  const onHead = (x: number, y: number) =>
    Math.abs(x - flight.x) < s.size * 0.27 && y > flight.y - s.size * 0.36 && y < flight.y + s.size * 0.02;
  /** The cursor moved: is it petting her? Only while she's floating free (not held, thrown or in a game). */
  const pet = (x: number, y: number) => {
    const free = !s.press && !tag.playing && (flight.mode === 'hover' || flight.mode === 'fly');
    onPet(petting.feed(x, free && onHead(x, y), Date.now()));
  };
  const onPet = (e: PetEvent | null) => {
    const st = stageRef.current;
    if (!e || !st) return;
    const now = Date.now();
    if (e === 'end') return;
    if (e === 'start' || now - s.petNoticeAt > 3000) { // her mind hears about it every few seconds, not every stroke
      s.petNoticeAt = now;
      mimi.notice({ type: 'petted' }); // happy eyes and an ear wiggle (a calmer one when she's grumpy)
      life.feel('petted');
      if (flight.mode === 'fly' && Date.now() >= s.orderedUntil) flight.goTo(flight.x, flight.y); // she stops to enjoy it
    } else {
      st.express('happy', 1200); // keep the happy eyes going while you pet
      if (Math.random() < 0.2) st.react('ear_wiggle');
    }
    if (e === 'start' || Math.random() < 0.5) floatHearts(flight.x, flight.y - s.size * 0.4, st.pixelSize(), e === 'start' ? 2 : 1);
    if (e === 'start') maybeSillyLine(PETTING_QUIPS);
  };

  // --- Screens ---------------------------------------------------------------------------------------------------
  /** Is this window point on one of your other screens? */
  const onOtherScreen = (x: number, y: number) => {
    const a = s.area;
    if (!a || (x >= 0 && y >= 0 && x < a.width && y < a.height)) return false;
    const gx = x + a.x, gy = y + a.y; // the same point on the desktop
    return s.screens.some((r) => gx >= r.x && gy >= r.y && gx < r.x + r.width && gy < r.y + r.height);
  };
  /**
   * Her window now covers another screen (main: electron/main.js place()). Window coordinates are relative to it, so
   * everything she knows about places shifts by the difference: she stays on the same spot of the desktop, and a drag
   * or throw carries on across the border. Called over or sent by your choice: she flies in from the side she came from.
   */
  const screenMoved = (sc: Rect & { was?: Rect; why?: string; screens?: Rect[] }) => {
    const was = s.area;
    s.area = { x: sc.x, y: sc.y, width: sc.width, height: sc.height };
    if (sc.screens) s.screens = sc.screens;
    s.crossing = 0;
    flight.setBounds(sc.width, sc.height, s.pad);
    if (!was || (was.x === sc.x && was.y === sc.y && sc.why !== 'refit')) return;
    const dx = was.x - sc.x, dy = was.y - sc.y;
    flight.shift(dx, dy);
    window.setTimeout(() => stageRef.current?.resize(true), 100); // the new screen may have another pixel density (pixel art snaps to it)
    s.cursor = { x: s.cursor.x + dx, y: s.cursor.y + dy };
    if (s.press) { s.press.x += dx; s.press.y += dy; }
    const half = s.size / 2;
    const near = (v: number, max: number) => Math.max(-half, Math.min(max + half, v)); // just past the edge, out of sight
    if (sc.why === 'call' || sc.why === 'choice') {
      endGame();
      petting.stop();
      flight.place(near(flight.x, sc.width), near(flight.y, sc.height)); // she pops in from that side…
      if (sc.why === 'choice') { // …and settles somewhere comfortable (a call: summon/come pick the spot)
        obey(6_000);
        flight.goTo(sc.width * (flight.x < sc.width / 2 ? 0.3 : 0.7), sc.height * 0.6, 700 * s.speed);
        stageRef.current?.react('wave', true);
      }
    } else if (sc.why === 'refit' && (flight.x < 0 || flight.y < 0 || flight.x > sc.width || flight.y > sc.height)) {
      flight.place(sc.width / 2, sc.height * 0.6); // her screen went away: she's on the main one now
    }
  };

  // --- Orders ------------------------------------------------------------------------------------------------
  /** A spot beside the cursor (on the roomier side), never on top of what you're pointing at. */
  const besideCursor = () => {
    const side = s.cursor.x > innerWidth / 2 ? -1 : 1;
    const x = s.cursor.x > -1e3 ? s.cursor.x + side * 170 : innerWidth / 2;
    const y = s.cursor.y > -1e3 ? s.cursor.y + 20 : innerHeight / 2;
    return [x, y] as const;
  };
  const obey = (ms: number) => { s.orderedUntil = Date.now() + ms; }; // her own plans wait while she does as asked
  const summon = () => { // hotkey: come here and listen
    endGame();
    obey(20_000);
    flight.goTo(...besideCursor(), 900 * s.speed);
    openChat();
  };
  const come = () => { // tray: "call her over"
    endGame();
    obey(10_000);
    flight.goTo(...besideCursor(), 700 * s.speed);
    stageRef.current?.react('wave', true);
  };
  const cameBack = (awayMs: number) => {
    mimi.notice({ type: 'returned', awayMs }); // her mind: happier, awake, a wave or a hop
    life.feel('returned');
    obey(8_000);
    if (!s.settings.stayPut && !quiet()) flight.goTo(...besideCursor(), 520 * s.speed); // staying put: she waves from her spot
    const line = onReturn(awayMs);
    if (line && !quiet()) say(line);
  };

  /** Reminders whose time has come: she comes over (unless staying put), waves, and the bubble stays until seen. */
  const remind = (now: number) => {
    const due = memory.dueReminders(now);
    if (!due.length) return;
    for (const r of due) r.done = now;
    saveMemory();
    const late = now - Math.min(...due.map((r) => r.due)) > 5 * 60_000;
    const what = due.map((r) => r.what).join(', and ');
    desk.showNow(); // if you hid her for an hour, a reminder you set still comes through
    endGame();
    if (!s.settings.stayPut && !quiet()) {
      obey(8_000);
      flight.goTo(...besideCursor(), 700 * s.speed);
    }
    stageRef.current?.react('wave', true);
    say(`${late ? 'while you were away, ' : 'hey! '}you asked me to remind you: ${what}.`, { sticky: true, force: true });
  };

  /** She starts a conversation: a follow-up, a to-do, your name, or small talk (src/brain/initiative.ts). */
  const startTalking = () => {
    if (welcomingRef.current || offerRef.current) return; // she's asking something: no small talk on top of it
    const topic = pickTopic(memory, new Date(), s.app);
    const line = maskSwears(topic.line);
    const l = latest.current;
    if (l.chatOpen || l.replying || l.said) return; // you started talking meanwhile (or she's mid-line): yours wins
    if (topic.followUp) {
      topic.followUp.followedUp = true;
      saveMemory();
    }
    const today = new Date().toDateString();
    s.started = { day: today, n: (s.started.day === today ? s.started.n : 0) + 1 };
    s.lastTalkAt = Date.now();
    life.wants.drives.company = Math.max(0, life.wants.drives.company - 0.2); // talking scratches the itch a little
    stageRef.current?.react(Math.random() < 0.5 ? 'ear_wiggle' : 'wave');
    say(line, { ms: 30_000 }); // half a minute to notice it; click the bubble to answer
  };

  // Hit-testing: the window lets clicks fall through everywhere except on her and her bubble.
  const updateClickable = (x: number, y: number) => {
    const onHer = !!stageRef.current?.hitTest(x, y);
    const b = bubbleRef.current;
    const onBubble = !!b && b.dataset.open === '1' && inside(b.getBoundingClientRect(), x, y);
    const want = !!s.press || onHer || onBubble;
    if (want !== s.clickable) {
      s.clickable = want;
      desk.setClickable(want);
    }
    pet(x, y);
    if (onHer && !s.over) {
      mimi.notice({ type: 'near' });
      life.feel('near');
    }
    s.over = onHer;
    if (bodyRef.current) bodyRef.current.style.cursor = s.press?.moved ? 'grabbing' : onHer ? 'grab' : '';
  };

  /** New choices from Settings or the tray: applied live, nothing reloads. */
  const applySettings = (next: Settings) => {
    const was = s.settings;
    s.settings = next;
    if (was.noticeWindows && !next.noticeWindows) setWorkWindows(null);
    s.size = SIZE_PX[next.size];
    s.pad = Math.round(s.size * 0.38);
    s.speed = SPEED[next.speed];
    life.wants.impulsiveness = IMPULSE[next.personality];
    stageRef.current?.setStyle(next.style);
    if (bodyRef.current) {
      bodyRef.current.style.width = bodyRef.current.style.height = `${s.size}px`;
      stageRef.current?.resize(true); // her drawing buffer follows the new size
    }
    flight.setBounds(innerWidth, innerHeight, s.pad);
    showThoughts.current = next.showThoughts;
    if (!next.showThoughts) setThoughts(null);
    if (next.size !== was.size) stageRef.current?.react('ear_wiggle'); // she notices she changed size
    if (next.listen !== was.listen) s.earsBlocked = false; // switching it again: try again
    if (next.speak && !was.speak) { voice.current = null; setTimeout(() => speak("okay! i'll talk out loud now."), 300); }
    if (!next.speak && was.speak) window.speechSynthesis?.cancel();
    // "Stay put" switched on mid-trip: she stops right there instead of finishing her own journey
    // (a trip you asked for, like "Call her over", still finishes).
    if (next.stayPut && !was.stayPut && flight.mode === 'fly' && Date.now() >= s.orderedUntil) flight.goTo(flight.x, flight.y);
  };

  // The latest versions of the handlers above, for listeners set up once.
  /** Should she be listening for "mimi" right now? Only when it makes sense, and never in secret. */
  const wantWake = () => s.settings.listen && !s.earsBlocked && !s.hidden && !s.locked && Date.now() >= s.quietUntil
    && !isQuietApp(s.app?.kind) && s.idle < AWAY_SEC;
  const syncEars = async () => {
    const want = wantWake();
    // Compare with what was asked for, not with whether the mic is on: tap-to-talk (and its first-time model
    // download) also uses the ears, and checking the state switched them off mid-sentence.
    if (want === ears.wakeWanted) return;
    if (want && !(await earsAllowed())) return;
    if (want) warmHearing();
    ears.setWake(want).catch(earsFailed);
  };

  const latest = useRef({ chatOpen, draft, replying, said, mood: mimi.moodView, notice: mimi.notice });
  latest.current = { chatOpen, draft, replying, said, mood: mimi.moodView, notice: mimi.notice };
  const focusEndPending = useRef(false);
  const showFocusEnd = () => {
    if (latest.current.replying) {
      focusEndPending.current = true;
      return;
    }
    focusEndPending.current = false;
    act.current.say("your focus session's done. nice work.", { ms: 30_000, force: true });
  };
  const act = useRef({ setFound, setWorkWindows, setAudioPicker, screenMoved, onOtherScreen, startGame, invite, endGame, onTag, onPet, summon, come, cameBack, closeChat, scheduleChatClose, updateClickable, say, applySettings, doActs, remind, startTalking, openChat, forgetChat, sendText, listen, syncEars, whisperProgress, showFocusEnd, hearing: () => s.settings.hearing });
  act.current = { setFound, setWorkWindows, setAudioPicker, screenMoved, onOtherScreen, startGame, invite, endGame, onTag, onPet, summon, come, cameBack, closeChat, scheduleChatClose, updateClickable, say, applySettings, doActs, remind, startTalking, openChat, forgetChat, sendText, listen, syncEars, whisperProgress, showFocusEnd, hearing: () => s.settings.hearing };

  // --- Grab & throw ------------------------------------------------------------------------------------------
  const down = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || !stageRef.current?.hitTest(e.clientX, e.clientY)) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    s.press = { x: e.clientX, y: e.clientY, ox: flight.x - e.clientX, oy: flight.y - e.clientY, moved: false };
    s.wakeLoop(); // picked up: follow your hand now, not after a slow (sleepy) frame gap
  };
  const move = (e: PointerEvent<HTMLDivElement>) => {
    const p = s.press;
    if (!p) return;
    if (!p.moved) {
      if (Math.hypot(e.clientX - p.x, e.clientY - p.y) < 5) return; // still a click
      p.moved = true;
      flight.grab(e.clientX + p.ox, e.clientY + p.oy);
      stageRef.current?.express('wide'); // whoa, picked up
    }
    flight.moveHand(e.clientX + p.ox, e.clientY + p.oy);
  };
  const up = () => {
    const p = s.press;
    s.press = null;
    if (!p) return;
    if (p.moved) {
      flight.release();
      s.thrown = true;
      stageRef.current?.express(null);
      mimi.notice({ type: 'dragged' });
      life.feel('dragged');
    } else if (tagHer()) {
      // a tag in your game, not a poke
    } else {
      mimi.notice({ type: 'poked' });
      life.feel('poked');
      if (chatOpen) closeChat();
      else {
        maybeSillyLine(POKE_QUIPS);
        openChat();
      }
    }
  };

  // --- Every frame: fly, place her and her bubble, pose her body ----------------------------------------------
  useEffect(() => {
    let last = performance.now(), savedAt = 0;
    flight.setBounds(innerWidth, innerHeight, s.pad);
    /** The rate that fits this moment (see FPS). */
    const pickFps = (now: number) => {
      const l = latest.current;
      if (s.forceFps >= 0) return s.forceFps;
      const FPS_NOW = s.lowPower ? LOW_FPS : FPS;
      if (s.locked) return FPS_NOW.locked;
      if (flight.mode !== 'hover' || s.press || l.replying || tag.playing || petting.active || stageRef.current?.isBusy()) return FPS_NOW.moving;
      if (l.mood?.asleep) return FPS_NOW.asleep;
      if (now - s.cursorAt < 600) return FPS_NOW.watching;
      if (l.chatOpen) return FPS_NOW.chatting;
      if (s.idle > 60) return FPS_NOW.away;
      return FPS_NOW.hovering;
    };
    // The rate for right now, also passed to her body. Asked before every frame (and 4 times a second while she
    // isn't drawn), so pacedLoop only wakes when there's a frame to draw (src/body/paced.ts).
    const gap = () => {
      const fps = pickFps(performance.now());
      if (fps !== s.fps) {
        s.fps = fps;
        stageRef.current?.setFps(fps);
      }
      return fps === 0 ? Infinity : fps >= 120 ? 0 : 1000 / fps;
    };
    // Same rate for moving her on screen: shifting her by a pixel also makes the system redraw the window.
    const frame = (now: number) => {
      const SIZE = s.size;
      const asleep = latest.current.mood?.asleep ?? false;
      const f = flight.step((now - last) / 1000, asleep); // she keeps her float even when staying put
      last = now;
      const body = bodyRef.current;
      // Pixel art glides smoothly but always lands on a whole screen pixel: placed between two, the sprite would be
      // blurred by the compositor. (Snapping to whole *art* pixels instead looked steppy.)
      const grid = stageRef.current?.pixelSize() ? 1 / (window.devicePixelRatio || 1) : 0;
      const snap = (v: number) => (grid ? Math.round(v / grid) * grid : v);
      const top = snap(f.y - SIZE / 2 + f.bob);
      const bobbed = top - snap(f.y - SIZE / 2); // the bob as it actually landed on screen: her shadow undoes exactly this
      if (body) body.style.transform = `translate3d(${snap(f.x - SIZE / 2)}px, ${top}px, 0)`;
      // Bubble beside her head, on the side with more room; kept on screen.
      const b = bubbleRef.current;
      if (b) {
        const left = f.x > innerWidth / 2;
        const bx = left ? f.x - SIZE * 0.28 - b.offsetWidth : f.x + SIZE * 0.28;
        const by = f.y - SIZE * 0.42 + f.bob;
        b.dataset.side = left ? 'left' : 'right';
        b.style.transform = `translate3d(${Math.max(8, Math.min(innerWidth - b.offsetWidth - 8, bx))}px, ${Math.max(8, Math.min(innerHeight - b.offsetHeight - 8, by))}px, 0)`;
      }
      const timer = focusTimerRef.current;
      if (timer) {
        const tx = f.x - timer.offsetWidth / 2;
        const ty = f.y - SIZE * 0.5 + f.bob - timer.offsetHeight + SIZE * 0.1;
        const timerY = Math.max(8, Math.min(innerHeight - timer.offsetHeight - 8, ty));
        timer.style.transform = `translate3d(${Math.max(8, Math.min(innerWidth - timer.offsetWidth - 8, tx))}px, ${timerY}px, 0)`;
      }
      if (tag.playing) act.current.onTag(tag.step({ now: Date.now(), cursor: s.cursor, at: { x: f.x, y: f.y }, size: SIZE, screen: { w: innerWidth, h: innerHeight, pad: s.pad } }));
      act.current.onPet(petting.tick(Date.now()));
      // Carried or thrown onto another screen: ask main to move her window there. Refused (between two screens
      // that don't touch) or no answer: she comes back onto her own screen.
      if ((f.mode === 'held' || f.mode === 'thrown') && !s.crossing && act.current.onOtherScreen(f.x, f.y)) {
        s.crossing = now;
        desk.cross(f.x + s.area!.x, f.y + s.area!.y);
      }
      if (s.crossing && now - s.crossing > 700) {
        s.crossing = 0;
        if (f.mode !== 'held' && (f.x < 0 || f.y < 0 || f.x > innerWidth || f.y > innerHeight)) flight.goTo(f.x, f.y, 600);
      }
      const st = stageRef.current;
      if (st) {
        st.setPose({ lean: f.lean, tip: f.tip, spin: f.spin, bob: bobbed, bobVel: f.bobVel, air: f.air, vx: f.vx, vy: f.vy, moving: f.mode !== 'hover' });
        // Long trips get the "travel" clip (and its landing "settle"); short hops are just the lean.
        const far = flight.remaining();
        if (!s.travelling && f.mode === 'fly' && far > 260) { s.travelling = s.longTrip = true; st.setTravelling(true); }
        if (s.travelling && (f.mode !== 'fly' || far < 70)) { s.travelling = false; st.setTravelling(false); }
        if (f.landed && (s.thrown || s.longTrip) && st.pixelSize()) {
          const spot = st.floorSpot();
          kickDust(spot.x, spot.y - bobbed, st.pixelSize()); // her ground, not where the bob has her this frame
        }
        if (f.landed) s.longTrip = false;
        if (f.landed && s.thrown) { s.thrown = false; st.react('settle'); }
      }
      if (now - savedAt > 5000) {
        savedAt = now;
        try {
          localStorage.setItem(POS_KEY, JSON.stringify({ x: f.x / innerWidth, y: f.y / innerHeight }));
        } catch {
          // no storage: she starts in her default spot next time
        }
      }
    };
    const loop = pacedLoop(frame, gap);
    s.wakeLoop = loop.wake;
    const resized = () => flight.setBounds(innerWidth, innerHeight, s.pad);
    window.addEventListener('resize', resized);
    return () => {
      loop.stop();
      window.removeEventListener('resize', resized);
    };
  }, [flight, s, tag, petting]);

  // --- Senses from the OS ------------------------------------------------------------------------------------
  useEffect(() => {
    const pointer = (e: globalThis.PointerEvent) => { // forwarded moves while click-through, and in a plain browser
      s.cursor = { x: e.clientX, y: e.clientY };
      s.cursorAt = performance.now();
      act.current.updateClickable(e.clientX, e.clientY);
    };
    window.addEventListener('pointermove', pointer, { passive: true });
    const esc = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (tag.playing) act.current.endGame('okay, game over!');
      else if (latest.current.chatOpen) act.current.closeChat();
      else { setSaid(''); setYouSaid(''); herLine.current = ''; act.current.setFound(null); act.current.setWorkWindows(null); act.current.setAudioPicker(null); } // dismiss a reminder, something she said, a file list
    };
    window.addEventListener('keydown', esc);
    const offs = [
      desk.onScreen((sc) => act.current.screenMoved(sc)),
      desk.onCursor((p) => {
        s.cursor = p;
        s.cursorAt = performance.now();
        stageRef.current?.lookAt(p.x, p.y); // her eyes follow you anywhere on screen
        act.current.updateClickable(p.x, p.y);
      }),
      desk.onActivity((a) => {
        s.focus = a.focus;
        s.idle = a.idle;
        if (a.idle >= AWAY_SEC && !s.awaySince) s.awaySince = Date.now() - a.idle * 1000;
        if (a.idle < 1) {
          s.locked = false; // any input means the screen is on again
          if (s.awaySince) {
            act.current.cameBack(Date.now() - s.awaySince);
            s.awaySince = 0;
          } else latest.current.notice({ type: 'activity' }); // you're here: she won't doze off on you
        }
      }),
      desk.onAway(() => { // screen locked or the Mac going to sleep
        if (!s.awaySince) s.awaySince = Date.now();
        s.locked = true;
      }),
      desk.onBack(() => { s.locked = false; }),
      desk.onSummon(() => act.current.summon()),
      desk.onCome(() => act.current.come()),
      desk.onSettings((next) => act.current.applySettings({ ...DEFAULT_SETTINGS, ...next })),
      desk.onListenOnce(() => act.current.listen()),
      desk.onWelcome(() => { // a moment after she appears, so you see her first
        window.setTimeout(() => { welcomingRef.current = true; setWelcoming(true); }, 1800);
      }),
      desk.onUpdate((o) => {
        if (welcomingRef.current) pendingOffer.current = o; // after the welcome
        else showOffer(o.start || !offerRef.current ? o : offerRef.current); // a yes from the tray restarts it as "start"
      }),
      desk.onHidden((h) => { s.hidden = h; }),
      desk.onVoiceProgress((pct) => act.current.say(`getting my ears ready… ${pct}%`, { sticky: true, force: true })),
      desk.onPower(({ low }) => {
        s.lowPower = low;
        stageRef.current?.setLowPower(low);
      }),
      desk.onQuiet((untilMs) => {
        const starting = untilMs > Date.now() && !(Date.now() < s.quietUntil);
        s.quietUntil = untilMs;
        if (starting) { // she stops where she is, with a little nod: "okay, i'll be quiet"
          act.current.endGame();
          if (flight.mode === 'fly' && Date.now() >= s.orderedUntil) flight.goTo(flight.x, flight.y);
          stageRef.current?.react('nod', true);
        }
      }),
      desk.onFocusTimer((untilMs) => {
        setFocusSessionUntil(untilMs > Date.now() ? untilMs : 0);
      }),
      desk.onFocusEnded(() => act.current.showFocusEnd()),
      desk.onApp((a) => {
        if (!a) { s.app = null; return; }
        if (s.app?.name !== a.name) s.app = { name: a.name, kind: kindOf(a.name, a.id), since: Date.now() };
      }),
      desk.onMemoryWiped(() => {
        memoryState.current.wiped = true;
        memoryState.current.canSave = true; // the damaged file she couldn't move is gone now: saving is safe again
        memory.forgetEverything();
        act.current.forgetChat(); // the conversation so far goes too, or she could still bring something up
        act.current.say("…huh. it's like we just met. hi! i'm mimi.");
      }),
      desk.onBlur(() => { // switching apps starts the idle close countdown; keep the latest reply visible
        const l = latest.current;
        if (l.chatOpen && !l.draft.trim() && !l.replying) act.current.scheduleChatClose();
      }),
    ];
    // Now that she's listening, main sends your settings, quiet/hidden, power and the first-launch welcome. Sent
    // on page load instead, they could arrive before React ran this effect: she then ran on the defaults (Stay
    // put off) until you next changed a setting.
    desk.ready();
    memoryReady.current = desk.memoryLoad().then(
      (saved) => {
        const st = memoryState.current;
        if (saved && typeof saved === 'object' && 'broken' in saved) {
          // Her memory file was unreadable or the wrong shape. Moved aside: she starts fresh and says so. Couldn't
          // be moved: she still works from memory this session (reminders fire), but never saves over that file.
          if (saved.keptAs) {
            act.current.say(`…my memory file was damaged, so i'm starting fresh. i kept the old one as ${saved.keptAs}.`, { sticky: true });
          } else {
            st.canSave = false;
            act.current.say("…i can't read my memory file and couldn't move it aside, so i won't save anything this time: what you tell me now lasts until i'm closed.", { sticky: true });
          }
        } else if (saved && !st.wiped) memory.mergeLoaded(saved); // "forget everything" during the load wins
        st.loaded = true;
        if (st.saveWaiting && st.canSave) desk.memorySave(memory.data);
      },
      () => { memoryState.current.loaded = true; }, // unreadable: start fresh, and saving is safe again
    );
    desk.screenNow().then((sc) => { if (!s.area) act.current.screenMoved(sc); });
    desk.appNow().then((a) => { if (a && !s.app) s.app = { name: a.name, kind: kindOf(a.name, a.id), since: Date.now() }; });
    return () => {
      window.removeEventListener('pointermove', pointer);
      window.removeEventListener('keydown', esc);
      offs.forEach((off) => off());
    };
  }, [flight, s, memory, showOffer, tag]);

  // --- Her own life: her drives choose, the body plays it; moments of the day --------------------------------
  useEffect(() => {
    let n = 0;
    const id = setInterval(() => {
      n++;
      const now = Date.now();
      const l = latest.current;
      const mood = l.mood;
      const st = stageRef.current;
      if (!mood || !st) return;
      // A game ends by itself when you're clearly busy: chatting, typing in another app, away, or she's hidden.
      if (tag.playing && (l.chatOpen || s.focus > 0.3 || s.idle > 20 || s.hidden || s.locked)) act.current.endGame();
      const engaged = l.chatOpen || !!s.press || flight.mode === 'held' || flight.mode === 'thrown' || now < s.orderedUntil
        || tag.playing || petting.active;
      const step = life.tick({
        now, mood: mood.mood, asleep: mood.asleep, focus: s.focus, idleSec: s.idle, cursor: s.cursor,
        at: { x: flight.x, y: flight.y }, flying: flight.mode === 'fly',
        screen: { w: innerWidth, h: innerHeight, pad: s.pad }, stayPut: s.settings.stayPut || now < s.quietUntil || mood.nodding, edges: s.settings.edges, engaged,
      });
      if (step?.go) flight.goTo(step.go.x, step.go.y, step.go.speed * s.speed);
      if (step?.clip) {
        if (step.happy) st.express('happy', 2000);
        st.react(step.clip);
      }
      // Asleep: a z floats up from her head every couple of seconds (small, big, small…).
      if (mood.asleep && n % 2 === 0 && !s.hidden && !s.locked) floatZ(flight.x + s.size * 0.12, flight.y - s.size * 0.3, st.pixelSize(), n % 4 === 0);
      if (showThoughts.current) setThoughts(life.thought());
      act.current.syncEars(); // start or stop listening for "mimi" as things change (cheap when nothing does)
      // Reminders: when their time comes and you're at the computer (otherwise as soon as you're back).
      // Waits only if you've been away 5+ minutes (or the screen is locked); then it greets you when you're back.
      if (memoryState.current.loaded && !s.locked && s.idle < AWAY_SEC && !l.replying) act.current.remind(now);
      // Speaking first: every 15 s she considers it (src/brain/initiative.ts decides).
      if (n % 15 === 0 && memoryState.current.loaded) {
        const today = new Date().toDateString();
        const ok = goodMoment({
          now, idleSec: s.idle, focus: s.focus, asleep: mood.asleep, locked: s.locked,
          busy: l.chatOpen || l.replying || !!l.said, company: life.wants.drives.company,
          lastTalkAt: s.lastTalkAt, todayCount: s.started.day === today ? s.started.n : 0,
          quiet: isQuietApp(s.app?.kind) || now < s.quietUntil || now < s.gentleUntil,
        }, memory.dueFollowUps(now).length > 0);
        if (ok) act.current.startTalking();
        // Or maybe she'd rather play (play.ts wantsToPlay: lonely, lively, you're right there and not busy).
        else if (!tag.playing && wantsToPlay({
          now, idleSec: s.idle, focus: s.focus, energy: mood.mood.energy, company: life.wants.drives.company,
          asleep: mood.asleep, busy: l.chatOpen || l.replying || !!l.said,
          quiet: isQuietApp(s.app?.kind) || now < s.quietUntil || now < s.gentleUntil || s.hidden, stayPut: s.settings.stayPut,
        })) act.current.invite();
      }
      // Once a minute, while you're here: anything to say about the time of day?
      if (n % 60 === 0 && s.idle < 60 && !mood.asleep && now >= s.quietUntil && now >= s.gentleUntil) {
        const line = onTheHour(now);
        if (line) act.current.say(line);
      }
    }, 1000);
    return () => clearInterval(id);
  }, [flight, life, s, memory, tag, petting]);

  const onStage = (st: MimiStage | null) => {
    stageRef.current = st;
    mimi.viewProps.onStage(st);
    if (!st) return;
    st.setStyle(s.settings.style); // settings can arrive before her body has loaded
    st.setLowPower(s.lowPower); // so can the power state
    const line = onReturn(0); // first start of the day in the morning: "good morning!"
    if (line) {
      st.react('wave');
      act.current.say(line);
    }
  };

  const visible = welcoming || !!offer || chatOpen || !!said || replying || earState === 'listening' || earState === 'loading' || earState === 'transcribing';
  return (
    <>
      <div id="dust" aria-hidden="true" />
      <div ref={bodyRef} className="mimi-body" onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up}>
        <MimiView className="stage" onStage={onStage} onPoke={() => {}} dragSpin={false} />
      </div>
      {focusSessionUntil > Date.now() && <FocusTimer until={focusSessionUntil} elementRef={focusTimerRef} />}
      {thoughts && <ThoughtsPanel t={thoughts} />}
      <div
        ref={bubbleRef}
        className={`bubble ${visible ? 'on' : ''} ${said && !chatOpen && !replying ? 'answerable' : ''}`}
        data-open={visible ? '1' : '0'}
        aria-live="polite"
        onClick={() => { if (!chatOpen && !replying && said) openChat(); }} // answer what she said
      >
        {welcoming ? <Welcome onDone={endWelcome} /> : offer ? <UpdateOffer key={`${offer.version}${offer.start ? '!' : ''}`} {...offer} onDone={endOffer} /> : <>
        {chatOpen && (
          <div className="chat-header" onClick={(e) => e.stopPropagation()}>
            <span className="chat-title"><i aria-hidden="true" />mimi</span>
            <button type="button" className="chat-close" onClick={() => closeChat()} aria-label="Close chat" title="Close chat">×</button>
          </div>
        )}
        {earState === 'loading' && !said && <p className="hint thinking">getting my ears ready…</p>}
        {earState === 'listening' && <p className="hint listening">listening… {hearing && <b>{hearing}</b>}</p>}
        {earState === 'transcribing' && <p className="hint thinking">…</p>}
        {youSaid && earState !== 'listening' && (
          <div className="user-message">
            <span>you</span>
            <p className="you-said">{youSaid}</p>
          </div>
        )}
        {(said || replying) && (
          <p className="said">
            {said}
            {replying && <span className="caret" />}
          </p>
        )}
        {found && !replying && (
          <ul className="files" onClick={(e) => e.stopPropagation()}>
            {found.map((f, i) => (
              <li key={i}>
                <span className="kind" aria-hidden="true">{FILE_ICON[f.kind]}</span>
                <span className="file">
                  <b title={f.name}>{f.name}</b>
                  <small title={f.where}>{f.modified ? `${whenLabel(f.modified)} · ` : ''}{f.inside ? 'words inside · ' : ''}{f.where}</small>
                </span>
                <button type="button" onClick={() => openFound(i, 'open')}>open</button>
                <button type="button" onClick={() => openFound(i, 'show')} title="show in its folder">show</button>
              </li>
            ))}
          </ul>
        )}
        {workWindows && !replying && (
          <>
            <ul className="files work-windows" onClick={(e) => e.stopPropagation()}>
              {workWindows.windows.map((w) => (
                <li key={w.id}>
                  <span className="file">
                    <b title={w.title}>{w.title}</b>
                    <small title={w.appName}>{w.appName}</small>
                  </span>
                  <button type="button" onClick={() => chooseWorkWindow(w)}>use</button>
                </li>
              ))}
            </ul>
            <div className="confirm">
              <button type="button" onClick={(e) => { e.stopPropagation(); cancelWorkWindow(); }}>cancel</button>
            </div>
          </>
        )}
        {audioPicker && !replying && (
          <>
            <ul className="files work-windows" onClick={(e) => e.stopPropagation()}>
              {audioPicker.map((d) => (
                <li key={d.id}>
                  <span className="file">
                    <b title={d.name}>{d.name}</b>
                    <small>{d.kind === 'input' ? 'mic' : 'speaker'}{d.isDefault ? ' · active' : ''}</small>
                  </span>
                  <button type="button" disabled={d.isDefault} onClick={() => chooseAudioDevice(d)}>
                    {d.isDefault ? 'active' : 'use'}
                  </button>
                </li>
              ))}
            </ul>
            <div className="confirm">
              <button type="button" onClick={(e) => { e.stopPropagation(); cancelAudioPicker(); }}>cancel</button>
            </div>
          </>
        )}
        {confirming && !replying && (
          <div className="confirm">
            <button type="button" className="yes" onClick={(e) => { e.stopPropagation(); confirm(true); }}>yes</button>
            <button type="button" onClick={(e) => { e.stopPropagation(); confirm(false); }}>no</button>
          </div>
        )}
        {questOffer && !replying && !confirming && !pendingPlanRef.current && (
          <div className="confirm">
            {questOffer.outline && questOffer.steps && <button type="button" onClick={(e) => { e.stopPropagation(); openChat(); }}>revise plan</button>}
            <button type="button" className="yes" onClick={(e) => { e.stopPropagation(); chooseQuest(true); }}>{questOffer.steps ? 'track these steps' : 'make it a quest'}</button>
            <button type="button" onClick={(e) => { e.stopPropagation(); chooseQuest(false); }}>not now</button>
          </div>
        )}
        {helpline && !replying && (
          <div className="confirm">
            <button type="button" className="yes" onClick={(e) => { e.stopPropagation(); openHelpline(); }}>find a helpline</button>
          </div>
        )}
        {inviting && !confirming && !replying && (
          <div className="confirm">
            <button type="button" className="yes" onClick={(e) => { e.stopPropagation(); answerInvite(true); }}>yes!</button>
            <button type="button" onClick={(e) => { e.stopPropagation(); answerInvite(false); }}>not now</button>
          </div>
        )}
        {chatOpen && !said && !replying && <p className="hint">hi! what is it?</p>}
        {replying && !said && <p className="hint thinking">thinking…</p>}
        {brainNote && !replying && <p className="hint note">{brainNote}</p>}
        {chatOpen && (
          <form onSubmit={send}>
            <input
              ref={inputRef}
              value={draft}
              onChange={(e) => {
                const value = e.target.value;
                setDraft(value);
                if (value.trim()) clearTimeout(chatCloseTimer.current);
                else if (latest.current.chatOpen && !latest.current.replying) scheduleChatClose();
              }}
              placeholder={replying ? '' : 'say something…'}
              aria-label="Your message"
              autoComplete="off"
              spellCheck={false}
            />
            <button type="button" className={`mic ${earState === 'listening' ? 'on' : ''}`} onClick={listen} aria-label="Talk instead of typing" title="talk instead of typing">
              🎙
            </button>
          </form>
        )}
        </>}
      </div>
    </>
  );
}

function FocusTimer({ until, elementRef }: { until: number; elementRef: RefObject<HTMLDivElement | null> }) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  const seconds = Math.max(0, Math.ceil((until - now) / 1000));
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const remaining = `${hours ? `${hours}:` : ''}${String(hours ? minutes : Math.floor(seconds / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`;
  return (
    <div ref={elementRef} className="focus-timer" role="timer" aria-label={`Focus session: ${remaining} remaining`}>
      <span>focus</span><b>{remaining}</b>
    </div>
  );
}

const FILE_ICON: Record<FileKind, string> = {
  any: '📄', pdf: '📕', image: '🖼️', document: '📝', spreadsheet: '📊', slides: '📽️', video: '🎬', audio: '🎵', folder: '📁',
};

const ACTION_WORDS: Record<Thought['action'], string> = {
  explore: 'exploring', look_around: 'looking around', approach: 'coming to see you', watch: 'watching you',
  show_off: 'showing off', retreat: 'giving you room', rest: 'resting', nap: 'napping', busy: 'with you',
};

/** "Show her thoughts": her drives as bars, what she's doing, and how likely each choice was last time. */
function ThoughtsPanel({ t }: { t: Thought }) {
  const probs = t.probs ? (Object.entries(t.probs) as [Thought['action'], number][]).sort((a, b) => b[1] - a[1]) : [];
  return (
    <aside className="thoughts" aria-live="off">
      <p className="now">{ACTION_WORDS[t.action]}</p>
      {(Object.entries(t.drives) as [string, number][]).map(([k, v]) => (
        <div key={k} className="drive">
          <span>{k}</span>
          <i style={{ width: `${Math.round(v * 100)}%` }} />
        </div>
      ))}
      {probs.length > 0 && (
        <p className="odds">
          last choice: {probs.slice(0, 4).map(([a, p]) => `${ACTION_WORDS[a]} ${Math.round(p * 100)}%`).join(' · ')}
        </p>
      )}
    </aside>
  );
}

function pick<T>(xs: T[]): T {
  return xs[Math.floor(Math.random() * xs.length)];
}
