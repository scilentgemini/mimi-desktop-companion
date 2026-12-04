import { useEffect, useRef, useState } from 'react';
import * as tf from '@tensorflow/tfjs';
import type { MimiStage } from '../body/stage';
import { carry, reactTo, type LearningEvent } from '../body/gestures';
import { IntentClassifier, type Heard, type IntentFile, type Reaction } from '../brain/intent';
import { Mind, type LogEntry, type Mood, type MindState, type Sense } from '../brain/mood';
import { postureFor, reactionFor } from '../brain/behaviour';
import intents from '../brain/intents.json';

// Everything that makes Mimi *her* on a page, in one place: her body, her ears and her mood.
// Any part of the page (the chat, either lab) reports what happened through this, and she reacts.

export type MoodView = { mood: Mood; asleep: boolean; nodding: boolean; log: LogEntry[]; quietMs: number; hour: number };
export type MimiApi = ReturnType<typeof useMimi>;

const MIND_KEY = 'mimi-mind'; // her mood between visits, in this browser
const BACK_AFTER_MS = 10 * 60_000; // away this long counts as "you came back"
const TICK_MS = 8000; // while training, a "think" clip this often

export function useMimi() {
  const stageRef = useRef<MimiStage | null>(null);
  const mindRef = useRef<Mind | null>(null);
  const earsRef = useRef<IntentClassifier | null>(null);
  const intentsRef = useRef<IntentFile>(structuredClone(intents as IntentFile)); // grows as you teach her
  const awayRef = useRef(0); // how long you were gone, greeted once her body is ready
  const busyRef = useRef(new Set<string>()); // what she's working on: 'train:letters', 'train:chat', 'reply'
  const [moodView, setMoodView] = useState<MoodView | null>(null);
  const [earsLearnt, setEarsLearnt] = useState(0); // 0..1 while she learns the phrases in intents.json

  const feel = (e: LearningEvent) => { if (stageRef.current) reactTo(stageRef.current, e); };

  const showMood = () => {
    const m = mindRef.current;
    if (m) setMoodView({ mood: { ...m.mood }, asleep: m.asleep, nodding: m.nodding, log: m.log, quietMs: m.quietFor(), hour: new Date().getHours() });
  };

  // Senses → her mind → a reaction that fits her mood → her body. `base` is the default reaction (from intents.json).
  const notice = (s: Sense, base?: Reaction, target?: Element | null) => {
    const m = mindRef.current;
    if (!m) return;
    const wasAsleep = m.asleep;
    const felt = { ...m.mood }; // she reacts the way she felt when it happened (a 1 a.m. hello gets a sleepy nod)
    const changed = m.sense(s);
    if (wasAsleep && !m.asleep) stageRef.current?.sleep(false); // she wakes: a blink, a stretch, then wide eyes
    if (!changed) return;
    const own = s.type === 'milestone' || s.type === 'confused'; // her own moments don't cut you off
    feel({ type: 'act', reaction: reactionFor(s, felt, base), target, interrupt: !own });
    showMood();
  };

  /** What kind of message is this? null until her ears have learned (a second or two after load). */
  const hear = (text: string): Heard | null => earsRef.current?.hear(text) ?? null;

  /**
   * You told her what a phrase meant: it joins that kind's examples (and src/brain/intents.json, dev only),
   * and her ears retrain in the background, swapping in when done. Her old ears keep working meanwhile.
   */
  const learnPhrase = async (intent: string, phrase: string) => {
    const kind = intentsRef.current.intents[intent];
    const p = phrase.trim().toLowerCase();
    if (!kind || !p || kind.examples.includes(p)) return;
    kind.examples.push(p);
    if (import.meta.env.DEV) {
      fetch('/__intents', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ intent, phrase: p }) }).catch(() => {});
    }
    const ears = await IntentClassifier.learn(intentsRef.current);
    earsRef.current?.dispose();
    earsRef.current = ears;
  };

  /** Start or stop a job. While any job runs her eyes pulse and she doesn't tire from your silence. */
  const setBusy = (job: string, on: boolean) => {
    const jobs = busyRef.current;
    const was = jobs.size > 0;
    if (on) jobs.add(job);
    else jobs.delete(job);
    if (!was && jobs.size) feel({ type: job.startsWith('train') ? 'start' : 'think' });
    if (was && !jobs.size) feel({ type: 'pause' });
  };

  // Her mind: loaded from last visit (feelings settle as if the time passed), ticks every second, saved as it goes.
  useEffect(() => {
    let saved: MindState | null = null;
    try {
      saved = JSON.parse(localStorage.getItem(MIND_KEY) ?? 'null');
    } catch {
      // storage blocked: she starts fresh
    }
    const mind = new Mind(saved);
    mindRef.current = mind;
    if (saved && Date.now() - saved.savedAt > BACK_AFTER_MS) awayRef.current = Date.now() - saved.savedAt;
    const persist = () => {
      try {
        localStorage.setItem(MIND_KEY, JSON.stringify(mind.save()));
      } catch {
        // no storage: she just won't remember
      }
    };
    let n = 0;
    const id = setInterval(() => {
      n++;
      const busy = busyRef.current.size > 0;
      mind.tick(1, Date.now(), busy);
      if (stageRef.current) carry(stageRef.current, postureFor(mind.mood, mind.asleep), busy);
      const training = [...busyRef.current].some((j) => j.startsWith('train'));
      if (training && n % (TICK_MS / 1000) === 0) feel({ type: 'tick' });
      showMood();
      if (n % 5 === 0) persist();
    }, 1000);
    const active = () => notice({ type: 'activity' });
    const events = ['pointermove', 'pointerdown', 'keydown', 'wheel', 'touchstart'] as const;
    for (const ev of events) window.addEventListener(ev, active, { passive: true });
    window.addEventListener('pagehide', persist);
    showMood();
    return () => {
      clearInterval(id);
      for (const ev of events) window.removeEventListener(ev, active);
      window.removeEventListener('pagehide', persist);
      persist();
      mindRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Her ears learn the phrases in intents.json once the GPU is ready.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      await tf.ready();
      const ears = await IntentClassifier.learn(intentsRef.current, (p) => !cancelled && setEarsLearnt(p));
      if (cancelled) ears.dispose();
      else earsRef.current = ears;
    })();
    return () => {
      cancelled = true;
      earsRef.current?.dispose();
      earsRef.current = null;
    };
  }, []);

  const onStage = (s: MimiStage | null) => {
    stageRef.current = s;
    if (s && awayRef.current) {
      notice({ type: 'returned', awayMs: awayRef.current });
      awayRef.current = 0;
    }
  };

  return {
    mind: () => mindRef.current, // dev tools only
    feel,
    notice,
    hear,
    learnPhrase,
    setBusy,
    moodView,
    earsLearnt,
    /** Spread onto <MimiView>: her body, wired to her senses. */
    viewProps: {
      onStage,
      onPoke: () => notice({ type: 'poked' }),
      onDrag: () => notice({ type: 'dragged' }),
      onNear: () => notice({ type: 'near' }),
    },
  };
}
