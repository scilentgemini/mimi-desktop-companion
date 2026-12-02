import { useEffect, useRef, useState } from 'react';
import * as tf from '@tensorflow/tfjs';
import chatsFile from '../../corpus/chats.txt?raw';
import { parseChats } from '../chat-brain/chats';
import { ChatTrainer } from '../chat-brain/chatTrainer';
import { loadBest } from '../chat-brain/memory';

// Her chat-brain on the desktop: wakes up with her best saved brain (the one the lab trained) and only answers.
// No training here on purpose: training keeps the GPU busy, which would drain a laptop while she sits on screen.
// She gets smarter in her lab (the separate `mimi` project); `npm run brain:import` copies her new best here.
export function useReplyBrain() {
  const ref = useRef<ChatTrainer | null>(null);
  const [ready, setReady] = useState(false);
  const [step, setStep] = useState<number | null>(null); // which save she woke with (null = untrained)

  useEffect(() => {
    let cancelled = false;
    (async () => {
      await tf.ready();
      const t = new ChatTrainer(parseChats(chatsFile));
      const loaded = await loadBest(t, 'chat');
      if (cancelled) return t.dispose();
      ref.current = t;
      setStep(loaded?.step ?? null);
      setReady(true);
    })();
    return () => {
      cancelled = true;
      ref.current?.dispose();
      ref.current = null;
    };
  }, []);

  return { ref, ready, step };
}
