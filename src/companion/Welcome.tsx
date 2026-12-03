// First launch: Mimi asks, in her own bubble, which brain you'd like. Shown once (main.js keeps `welcomed`).
//
//   cloudflare      → Settings opens at Brain; she uses Cloudflare once a working key is saved there
//   on this computer → Ollama + her model. No commands to type: if Ollama is missing she opens its download page,
//                      and once it's running she downloads her model herself, with progress in the bubble
//   keep me company  → her own tiny brain: she's a small companion, chat stays very simple
//
// Every choice can be changed later in Settings → Brain. Leaving halfway ("on this computer" but Ollama
// never installed) doesn't count as chosen: she asks again next launch.

import { useEffect, useState } from 'react';
import { desk } from './desk';

type Step =
  | { kind: 'ask' }
  | { kind: 'install'; notYet?: boolean } // Ollama isn't running: install it, then tell her
  | { kind: 'pulling'; pct: number }
  | { kind: 'failed'; why: string }
  | { kind: 'bye'; line: string }; // her last line, then the bubble goes back to normal

export function Welcome({ onDone }: { onDone: () => void }) {
  const [step, setStep] = useState<Step>({ kind: 'ask' });

  useEffect(() => desk.onPullProgress((pct) => setStep((s) => (s.kind === 'pulling' ? { kind: 'pulling', pct } : s))), []);
  useEffect(() => {
    if (step.kind !== 'bye') return;
    const t = window.setTimeout(onDone, 3500 + step.line.length * 50);
    return () => clearTimeout(t);
  }, [step, onDone]);

  const pick = async (choice: 'cloudflare' | 'tiny') => {
    const r = await desk.welcome(choice);
    setStep({
      kind: 'bye',
      line: choice === 'tiny'
        ? "okay! i'll just keep you company. you can give me a bigger brain anytime in settings."
        : r.keyWindow
          ? "paste your cloudflare key in the settings window that just opened, and i'll start using it!"
          : "got it! i'm using your cloudflare key. talk to me anytime ✨",
    });
  };

  /** "On this computer": what's there already decides the next step. */
  const local = async (afterInstall = false) => {
    const st = await desk.ollamaStatus();
    if (!st.running) return setStep({ kind: 'install', notYet: afterInstall });
    if (!st.hasModel) {
      setStep({ kind: 'pulling', pct: 0 });
      const r = await desk.ollamaPull();
      if (!r.ok) return setStep({ kind: 'failed', why: r.error ?? 'something went wrong' });
    }
    await desk.welcome('local');
    setStep({ kind: 'bye', line: 'done! my brain lives on your computer now. talk to me anytime ✨' });
  };

  const stop = (fn: () => void) => (e: React.MouseEvent) => { e.stopPropagation(); fn(); }; // not "answer her line"

  switch (step.kind) {
    case 'ask':
      return (
        <>
          <p className="said">hi! i'm mimi 👋 to really talk, i need a brain. which one should i use?</p>
          <div className="choices">
            <button type="button" className="yes" onClick={stop(() => pick('cloudflare'))}>
              cloudflare <small>fast · online · needs a free key</small>
            </button>
            <button type="button" onClick={stop(() => local())}>
              on this computer <small>private · a big download, once</small>
            </button>
            <button type="button" onClick={stop(() => pick('tiny'))}>
              just keep me company <small>tiny brain · very simple chat</small>
            </button>
          </div>
        </>
      );
    case 'install':
      return (
        <>
          <p className="said">
            {step.notYet
              ? "i can't find it yet. is the ollama app installed and open?"
              : 'first i need ollama, a free app that runs my brain on your computer. install it, then tell me!'}
          </p>
          <div className="choices">
            <button type="button" className="yes" onClick={stop(() => desk.getOllama())}>open ollama.com</button>
            <button type="button" onClick={stop(() => local(true))}>it's installed</button>
            <button type="button" onClick={stop(() => setStep({ kind: 'ask' }))}>back</button>
          </div>
        </>
      );
    case 'pulling':
      return (
        <>
          <p className="said">downloading my brain… {step.pct}%</p>
          <div className="progress"><i style={{ width: `${step.pct}%` }} /></div>
          <p className="hint note">you can keep working, i'll tell you when it's done.</p>
        </>
      );
    case 'failed':
      return (
        <>
          <p className="said">hmm, that didn't work: {step.why}.</p>
          <div className="choices">
            <button type="button" className="yes" onClick={stop(() => local())}>try again</button>
            <button type="button" onClick={stop(() => setStep({ kind: 'ask' }))}>back</button>
          </div>
        </>
      );
    case 'bye':
      return <p className="said">{step.line}</p>;
  }
}
