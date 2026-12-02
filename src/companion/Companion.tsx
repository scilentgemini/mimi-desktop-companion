import { useEffect, useMemo, useRef, useState, type FormEvent, type PointerEvent } from 'react';
import * as tf from '@tensorflow/tfjs';
import { MimiView } from '../body/MimiView';
import type { MimiStage } from '../body/stage';
import { useMimi } from '../mimi/useMimi';
import { onReturn, onTheHour } from '../brain/moments';
import { moodWord } from '../brain/behaviour';
import type { BodyAct, Engine, Reply } from '../brain/engine';
import { OllamaEngine, TinyEngine } from '../brain/engines';
import { Memory, type Kept } from '../brain/memory';
import { looksLikeKeeping } from '../brain/keeper';
import { goodMoment, pickTopic } from '../brain/initiative';
import { answerWhatImDoing, appNote, asksWhatImDoing, isQuietApp, kindOf, type CurrentApp } from '../brain/apps';
import type { Turn } from '../brain/engine';
import { desk } from './desk';
import { Flight } from './flight';
import { Life, type Thought } from './life';
import { DEFAULT_SETTINGS, IMPULSE, REPLY_TEMP, SIZE_PX, SPEED, type Settings } from './settings';
import { useReplyBrain } from './useReplyBrain';

// Mimi's desktop body. The window covers the whole screen but is see-through and click-through; only she
// (and her speech bubble) catch the mouse. Same mind, ears and chat-brain as the website (useMimi, useReplyBrain);
// what's new here is a body that flies (flight.ts), drives that decide what she does (src/brain/drives.ts,
// played by life.ts) and OS senses (electron/main.js).

// Size, speed, impulsiveness and reply style come from the tray menu: see settings.ts.
const AWAY_SEC = 5 * 60; // no input on the computer this long = you're away
const TYPE_MS = 22; // per letter when she "types" an answer that arrived all at once (the local model's)
const FORGET_CHAT_MS = 3 * 60_000; // a new conversation after this long without one
const POS_KEY = 'mimi-desk-pos';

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

export function Companion() {
  const mimi = useMimi();
  const brain = useReplyBrain();
  const stageRef = useRef<MimiStage | null>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const bubbleRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const flight = useMemo(() => new Flight(...startPos()), []);
  const life = useMemo(() => new Life(), []);
  // Dev only: poke at her from the DevTools console (`__mimi.life.thought()`, `__mimi.life.wants.drives`).
  if (import.meta.env.DEV) {
    (window as unknown as { __mimi: object }).__mimi = {
      life, flight, stage: () => stageRef.current, s: () => s,
      memory: () => memory, talk: () => act.current.startTalking(), // dev: inspect her memory, make her speak first
    };
  }
  // Per-frame / per-sense state that must not re-render React.
  const s = useRef({
    cursor: { x: -1e4, y: -1e4 },
    focus: 0,
    idle: 0,
    awaySince: 0,
    settings: DEFAULT_SETTINGS,
    size: SIZE_PX.medium, // her canvas, px
    pad: Math.round(SIZE_PX.medium * 0.38), // her centre stays this far inside the screen edges
    speed: 1,
    clickable: false,
    over: false,
    press: null as null | { x: number; y: number; ox: number; oy: number; moved: boolean },
    thrown: false,
    travelling: false,
    orderedUntil: 0,
    cursorAt: 0, // when the cursor last moved
    lastTalkAt: Date.now(), // last time you two talked (either side started it): no chatter right after launch
    started: { day: '', n: 0 }, // conversations she started today
    starting: false, // an opener is being written
    app: null as CurrentApp | null, // the app you're in (only with "Notice which app I'm using")
    quietUntil: 0, // "Quiet for 1 hour" (tray): until when
    locked: false, // screen locked / Mac asleep
    fps: 0,
    forceFps: -1, // dev measuring only (__mimi.s().forceFps = 24): pin her rate; -1 = pick it as usual
  }).current;
  const [thoughts, setThoughts] = useState<Thought | null>(null); // "Show her thoughts" (tray), null = hidden
  const showThoughts = useRef(false);
  const [chatOpen, setChatOpen] = useState(false);
  const [said, setSaid] = useState('');
  const [replying, setReplying] = useState(false);
  const [draft, setDraft] = useState('');
  const history = useRef<Turn[]>([]);
  const lastChatAt = useRef(0);
  const talkRef = useRef(0);
  const sayTimer = useRef(0);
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
  // Her engines (src/brain/engines.ts): a local model through Ollama, and her own tiny chat-brain as the fallback.
  const engines = useMemo(() => {
    const temp = () => REPLY_TEMP[s.settings.replies];
    return {
      local: new OllamaEngine(() => s.settings.localModel, (body) => desk.ollama(body), () => temp() + 0.2),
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
    if (replying || (chatOpen && !force)) return;
    clearTimeout(sayTimer.current);
    setSaid(line);
    herLine.current = line;
    if (!sticky) sayTimer.current = window.setTimeout(() => { setSaid(''); herLine.current = ''; }, ms || 3500 + line.length * 60);
  };

  /** Drop the current conversation (her short-term memory of this chat). */
  const forgetChat = () => {
    talkRef.current++; // a reply still being written is abandoned
    history.current = [];
    herLine.current = '';
    lastChatAt.current = 0;
    setSaid('');
  };

  /** "Quiet for 1 hour" is on: no starting conversations, no wandering or flying over. Your reminders still show. */
  const quiet = () => Date.now() < s.quietUntil;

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
      app: appNote(s.app) || undefined,
      now: new Date(),
    };
  };

  const openChat = () => {
    clearTimeout(sayTimer.current);
    if (Date.now() - lastChatAt.current > FORGET_CHAT_MS) {
      history.current = [];
      setSaid('');
    }
    // Answering something she said by herself: it becomes part of the conversation.
    if (herLine.current) {
      history.current = [...history.current, { who: 'mimi' as const, text: herLine.current }].slice(-8);
      setSaid(herLine.current);
      herLine.current = '';
    }
    lastChatAt.current = Date.now();
    s.lastTalkAt = Date.now();
    setChatOpen(true);
    desk.focus(); // take the keyboard (she's otherwise a window that never has focus)
    setTimeout(() => inputRef.current?.focus(), 60);
  };

  const closeChat = (giveBack = true) => {
    setChatOpen(false);
    setDraft('');
    if (!replying) sayTimer.current = window.setTimeout(() => setSaid(''), 2500);
    if (giveBack) desk.release(); // keyboard back to the app you were in
  };

  const send = async (e: FormEvent) => {
    e.preventDefault();
    const message = draft.trim();
    if (!message || replying) return;
    const id = ++talkRef.current;
    // Ears + mood + body react at once, exactly like on the website; then her brain answers.
    const h = mimi.hear(message);
    mimi.notice({ type: 'heard', intent: h?.intent ?? 'other' }, h?.reaction, null);
    life.feel('heard');
    setDraft('');
    setSaid('');
    setBrainNote('');
    setReplying(true);
    mimi.setBusy('reply', true); // eyes pulse while she thinks
    s.lastTalkAt = Date.now();
    // "what am i doing?" with a known app: a plain fact, answered directly (see apps.ts asksWhatImDoing).
    if (s.app && asksWhatImDoing(message)) {
      const text = answerWhatImDoing(s.app, message);
      stageRef.current?.react('nod', true);
      for (let i = 1; i <= text.length; i++) {
        if (id !== talkRef.current) return;
        setSaid(text.slice(0, i));
        await new Promise((r) => setTimeout(r, TYPE_MS));
      }
      history.current = [...history.current, { who: 'you' as const, text: message }, { who: 'mimi' as const, text }].slice(-8);
      lastChatAt.current = Date.now();
      setReplying(false);
      mimi.setBusy('reply', false);
      return;
    }
    const picked: Engine = s.settings.brain === 'local' ? engines.local : engines.tiny;
    await memoryReady.current; // her memory must be loaded before she keeps (or reads) anything
    // 1. Anything worth keeping? (name, facts, reminder, note, to-do…) Done before she answers, so her reply only
    //    confirms what was really saved. Engines that can't (her tiny brain) keep nothing.
    let keptItems: Kept[] = [];
    let couldKeep = !!picked.keep;
    if (picked.keep) {
      try {
        const found = await picked.keep(message, memory.openTodos().map((t) => t.text), memory.data.facts.map((f) => f.text));
        if (found) {
          keptItems = memory.apply(found, new Date(), message);
          if (keptItems.length) saveMemory();
        }
      } catch {
        couldKeep = false; // local model not running: she'll answer with her own brain below, and keep nothing
      }
    }
    // Asked to remember / remind / note something, but nothing could be kept: say so, don't pretend.
    const cantKeepNote = !couldKeep && looksLikeKeeping(message)
      ? s.settings.brain === 'local'
        ? "nothing was saved: the local model isn't running (her little brain can't keep reminders or notes)"
        : 'nothing was saved: her little brain can\'t keep reminders or notes. Tray → Brain → Local model'
      : '';
    if (id !== talkRef.current) return;
    // 2. Her answer, knowing what she remembers and what she just kept.
    const req = {
      history: history.current,
      message,
      state: innerState(),
      memory: memory.promptNote(),
      kept: keptItems.map((k) => k.said),
      onText: (soFar: string) => { if (id === talkRef.current) setSaid(soFar); },
    };
    let reply: Reply;
    try {
      try {
        reply = await picked.reply(req);
      } catch {
        if (picked === engines.tiny) throw new Error('no brain');
        reply = await engines.tiny.reply(req); // local model unavailable: her own brain answers instead
        if (id === talkRef.current) setBrainNote('her own little brain (local model not running)');
      }
      if (id !== talkRef.current) return;
      mimi.setBusy('reply', false);
      if (cantKeepNote) setBrainNote(cantKeepNote); // more useful than "which brain answered"
      act.current.doActs(reply.acts);
      // If something was kept but the model only gestured (or said nothing), she confirms it herself: you should
      // never have to guess whether a reminder was really set.
      const confirmation = keptItems.map((k) => k.confirm).join(' ');
      const text = (reply.text && reply.text !== '…' ? reply.text : confirmation) || (reply.acts.length ? '' : '…');
      if (!text) { // she only moved; nothing to say in the bubble
        setSaid('');
        return;
      }
      if (reply.engine === engines.local.name) {
        for (let i = 1; i <= text.length; i++) { // the local model answers all at once: she types it out
          if (id !== talkRef.current) return;
          setSaid(text.slice(0, i));
          await new Promise((r) => setTimeout(r, TYPE_MS));
        }
      }
      setSaid(text);
      history.current = [...history.current, { who: 'you' as const, text: message }, { who: 'mimi' as const, text }].slice(-8);
      lastChatAt.current = Date.now();
    } catch {
      if (id === talkRef.current) setSaid('…my brain is still waking up. try again in a moment?');
    } finally {
      if (id === talkRef.current) setReplying(false);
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
        flight.goTo(s.pad + Math.random() * (innerWidth - 2 * s.pad), s.pad + Math.random() * (innerHeight - 2 * s.pad), 420 * s.speed);
      }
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
    obey(20_000);
    flight.goTo(...besideCursor(), 900 * s.speed);
    openChat();
  };
  const come = () => { // tray: "call her over"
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
    if (!s.settings.stayPut && !quiet()) {
      obey(8_000);
      flight.goTo(...besideCursor(), 700 * s.speed);
    }
    stageRef.current?.react('wave', true);
    say(`${late ? 'while you were away, ' : 'hey! '}you asked me to remind you: ${what}.`, { sticky: true, force: true });
  };

  /** She starts a conversation: a follow-up, a to-do, your name, or small talk (src/brain/initiative.ts). */
  const startTalking = async () => {
    s.starting = true;
    const topic = pickTopic(memory, new Date(), s.app);
    let line = topic.fallback;
    if (s.settings.brain === 'local') {
      try {
        const r = await engines.local.opener({ topic: topic.topic, state: innerState(), memory: memory.promptNote(), history: history.current });
        if (r.text && r.text !== '…') line = r.text;
      } catch {
        // no local model: her fixed line is fine
      }
    }
    s.starting = false;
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
    if (onHer && !s.over) {
      mimi.notice({ type: 'near' });
      life.feel('near');
    }
    s.over = onHer;
    if (bodyRef.current) bodyRef.current.style.cursor = s.press?.moved ? 'grabbing' : onHer ? 'grab' : '';
  };

  /** New choices from the tray: applied live, nothing reloads. */
  const applySettings = (next: Settings) => {
    const was = s.settings;
    s.settings = next;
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
    // "Stay put" switched on mid-trip: she stops right there instead of finishing her own journey
    // (a trip you asked for, like "Call her over", still finishes).
    if (next.stayPut && !was.stayPut && flight.mode === 'fly' && Date.now() >= s.orderedUntil) flight.goTo(flight.x, flight.y);
  };

  // The latest versions of the handlers above, for listeners set up once.
  const act = useRef({ summon, come, cameBack, closeChat, updateClickable, say, applySettings, doActs, remind, startTalking, openChat, forgetChat });
  act.current = { summon, come, cameBack, closeChat, updateClickable, say, applySettings, doActs, remind, startTalking, openChat, forgetChat };
  const latest = useRef({ chatOpen, draft, replying, said, mood: mimi.moodView, notice: mimi.notice });
  latest.current = { chatOpen, draft, replying, said, mood: mimi.moodView, notice: mimi.notice };

  // --- Grab & throw ------------------------------------------------------------------------------------------
  const down = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || !stageRef.current?.hitTest(e.clientX, e.clientY)) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    s.press = { x: e.clientX, y: e.clientY, ox: flight.x - e.clientX, oy: flight.y - e.clientY, moved: false };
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
    } else {
      mimi.notice({ type: 'poked' });
      life.feel('poked');
      if (chatOpen) closeChat();
      else openChat();
    }
  };

  // --- Every frame: fly, place her and her bubble, pose her body ----------------------------------------------
  useEffect(() => {
    let raf = 0, last = performance.now(), savedAt = 0;
    flight.setBounds(innerWidth, innerHeight, s.pad);
    /** The rate that fits this moment (see FPS). */
    const pickFps = (now: number) => {
      const l = latest.current;
      if (s.forceFps >= 0) return s.forceFps;
      if (s.locked) return FPS.locked;
      if (flight.mode !== 'hover' || s.press || l.replying || stageRef.current?.isBusy()) return FPS.moving;
      if (l.mood?.asleep) return FPS.asleep;
      if (now - s.cursorAt < 600) return FPS.watching;
      if (l.chatOpen) return FPS.chatting;
      if (s.idle > 60) return FPS.away;
      return FPS.hovering;
    };
    const frame = (now: number) => {
      raf = requestAnimationFrame(frame);
      const fps = pickFps(now);
      if (fps !== s.fps) {
        s.fps = fps;
        stageRef.current?.setFps(fps);
      }
      // Same cap for moving her on screen: shifting her by a pixel also makes the system redraw the window.
      if (fps === 0 || now - last < 1000 / fps - 2) return;
      const SIZE = s.size;
      const asleep = latest.current.mood?.asleep ?? false;
      const f = flight.step((now - last) / 1000, asleep); // she keeps her float even when staying put
      last = now;
      const body = bodyRef.current;
      // Pixel art glides smoothly but always lands on a whole screen pixel: placed between two, the sprite would be
      // blurred by the compositor. (Snapping to whole *art* pixels instead looked steppy.)
      const grid = stageRef.current?.pixelSize() ? 1 / (window.devicePixelRatio || 1) : 0;
      const snap = (v: number) => (grid ? Math.round(v / grid) * grid : v);
      if (body) body.style.transform = `translate3d(${snap(f.x - SIZE / 2)}px, ${snap(f.y - SIZE / 2 + f.bob)}px, 0)`;
      // Bubble beside her head, on the side with more room; kept on screen.
      const b = bubbleRef.current;
      if (b) {
        const left = f.x > innerWidth / 2;
        const bx = left ? f.x - SIZE * 0.28 - b.offsetWidth : f.x + SIZE * 0.28;
        const by = f.y - SIZE * 0.42 + f.bob;
        b.dataset.side = left ? 'left' : 'right';
        b.style.transform = `translate3d(${Math.max(8, Math.min(innerWidth - b.offsetWidth - 8, bx))}px, ${Math.max(8, Math.min(innerHeight - b.offsetHeight - 8, by))}px, 0)`;
      }
      const st = stageRef.current;
      if (st) {
        st.setPose({ lean: f.lean, tip: f.tip, spin: f.spin, vx: f.vx, vy: f.vy, moving: f.mode !== 'hover' });
        // Long trips get the "travel" clip (and its landing "settle"); short hops are just the lean.
        const far = flight.remaining();
        if (!s.travelling && f.mode === 'fly' && far > 260) { s.travelling = true; st.setTravelling(true); }
        if (s.travelling && (f.mode !== 'fly' || far < 70)) { s.travelling = false; st.setTravelling(false); }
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
    raf = requestAnimationFrame(frame);
    const resized = () => flight.setBounds(innerWidth, innerHeight, s.pad);
    window.addEventListener('resize', resized);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener('resize', resized);
    };
  }, [flight, s]);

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
      if (latest.current.chatOpen) act.current.closeChat();
      else { setSaid(''); herLine.current = ''; } // dismiss a reminder or something she said
    };
    window.addEventListener('keydown', esc);
    const offs = [
      desk.onScreen(() => flight.setBounds(innerWidth, innerHeight, s.pad)),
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
      desk.onQuiet((untilMs) => {
        const starting = untilMs > Date.now() && !(Date.now() < s.quietUntil);
        s.quietUntil = untilMs;
        if (starting) { // she stops where she is, with a little nod: "okay, i'll be quiet"
          if (flight.mode === 'fly' && Date.now() >= s.orderedUntil) flight.goTo(flight.x, flight.y);
          stageRef.current?.react('nod', true);
        }
      }),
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
      desk.onBlur(() => { // you clicked into another app: an empty chat closes by itself
        const l = latest.current;
        if (l.chatOpen && !l.draft.trim() && !l.replying) act.current.closeChat(false);
      }),
    ];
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
    desk.appNow().then((a) => { if (a && !s.app) s.app = { name: a.name, kind: kindOf(a.name, a.id), since: Date.now() }; });
    return () => {
      window.removeEventListener('pointermove', pointer);
      window.removeEventListener('keydown', esc);
      offs.forEach((off) => off());
    };
  }, [flight, s, memory]);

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
      const engaged = l.chatOpen || !!s.press || flight.mode === 'held' || flight.mode === 'thrown' || now < s.orderedUntil;
      const step = life.tick({
        now, mood: mood.mood, asleep: mood.asleep, focus: s.focus, idleSec: s.idle, cursor: s.cursor,
        at: { x: flight.x, y: flight.y }, flying: flight.mode === 'fly',
        screen: { w: innerWidth, h: innerHeight, pad: s.pad }, stayPut: s.settings.stayPut || now < s.quietUntil, engaged,
      });
      if (step?.go) flight.goTo(step.go.x, step.go.y, step.go.speed * s.speed);
      if (step?.clip) {
        if (step.happy) st.express('happy', 2000);
        st.react(step.clip);
      }
      if (showThoughts.current) setThoughts(life.thought());
      // Reminders: when their time comes and you're at the computer (otherwise as soon as you're back).
      // Waits only if you've been away 5+ minutes (or the screen is locked); then it greets you when you're back.
      if (memoryState.current.loaded && !s.locked && s.idle < AWAY_SEC && !l.replying) act.current.remind(now);
      // Speaking first: every 15 s she considers it (src/brain/initiative.ts decides).
      if (n % 15 === 0 && !s.starting && memoryState.current.loaded) {
        const today = new Date().toDateString();
        const ok = goodMoment({
          now, idleSec: s.idle, focus: s.focus, asleep: mood.asleep, locked: s.locked,
          busy: l.chatOpen || l.replying || !!l.said, company: life.wants.drives.company,
          lastTalkAt: s.lastTalkAt, todayCount: s.started.day === today ? s.started.n : 0,
          quiet: isQuietApp(s.app?.kind) || now < s.quietUntil,
        }, memory.dueFollowUps(now).length > 0);
        if (ok) act.current.startTalking();
      }
      // Once a minute, while you're here: anything to say about the time of day?
      if (n % 60 === 0 && s.idle < 60 && !mood.asleep && now >= s.quietUntil) {
        const line = onTheHour(now);
        if (line) act.current.say(line);
      }
    }, 1000);
    return () => clearInterval(id);
  }, [flight, life, s, memory]);

  const onStage = (st: MimiStage | null) => {
    stageRef.current = st;
    mimi.viewProps.onStage(st);
    if (!st) return;
    st.setStyle(s.settings.style); // settings can arrive before her body has loaded
    const line = onReturn(0); // first start of the day in the morning: "good morning!"
    if (line) {
      st.react('wave');
      act.current.say(line);
    }
  };

  const visible = chatOpen || !!said || replying;
  return (
    <>
      <div ref={bodyRef} className="mimi-body" onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up}>
        <MimiView className="stage" onStage={onStage} onPoke={() => {}} dragSpin={false} />
      </div>
      {thoughts && <ThoughtsPanel t={thoughts} />}
      <div
        ref={bubbleRef}
        className={`bubble ${visible ? 'on' : ''} ${said && !chatOpen && !replying ? 'answerable' : ''}`}
        data-open={visible ? '1' : '0'}
        aria-live="polite"
        onClick={() => { if (!chatOpen && !replying && said) openChat(); }} // answer what she said
      >
        {(said || replying) && (
          <p className="said">
            {said}
            {replying && <span className="caret" />}
          </p>
        )}
        {chatOpen && !said && !replying && <p className="hint">hi! what is it?</p>}
        {replying && !said && <p className="hint thinking">thinking…</p>}
        {brainNote && !replying && <p className="hint note">{brainNote}</p>}
        {chatOpen && (
          <form onSubmit={send}>
            <input
              ref={inputRef}
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              placeholder={replying ? '' : 'say something…'}
              aria-label="Your message"
              autoComplete="off"
              spellCheck={false}
            />
          </form>
        )}
      </div>
    </>
  );
}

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
