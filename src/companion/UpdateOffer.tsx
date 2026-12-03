// A newer version of her is out (main checks GitHub now and then: electron/updates.js). She asks in her bubble;
// nothing is downloaded until you say yes. "start" = you already said yes (tray or Settings): she begins right away.
//
//   ask → downloading (progress) → she restarts as the new version
//                                → failed: try again / later
//                                → manual (macOS, can't replace herself here): the download page opened instead

import { useEffect, useRef, useState } from 'react';
import { desk } from './desk';

type Step =
  | { kind: 'ask' }
  | { kind: 'downloading'; pct: number }
  | { kind: 'failed'; why: string }
  | { kind: 'manual' };

export function UpdateOffer({ version, start, onDone }: { version: string; start?: boolean; onDone: () => void }) {
  const [step, setStep] = useState<Step>({ kind: 'ask' });
  const began = useRef(false);

  useEffect(() => desk.onUpdateProgress((pct) => setStep((s) => (s.kind === 'downloading' ? { kind: 'downloading', pct } : s))), []);

  const go = async () => {
    setStep({ kind: 'downloading', pct: 0 });
    const r = await desk.updateStart(); // on success she restarts and never gets here
    setStep(r.manual ? { kind: 'manual' } : { kind: 'failed', why: r.error ?? 'something went wrong' });
  };
  useEffect(() => {
    if (start && !began.current) { began.current = true; go(); }
  }, [start]);
  useEffect(() => {
    if (step.kind !== 'manual') return;
    const t = window.setTimeout(onDone, 9000);
    return () => clearTimeout(t);
  }, [step, onDone]);

  const later = () => { desk.updateLater(); onDone(); };
  const stop = (fn: () => void) => (e: React.MouseEvent) => { e.stopPropagation(); fn(); }; // not "answer her line"

  switch (step.kind) {
    case 'ask':
      return (
        <>
          <p className="said">a newer me is out! (v{version}) want it? i'll restart for a second.</p>
          <div className="choices">
            <button type="button" className="yes" onClick={stop(go)}>update</button>
            <button type="button" onClick={stop(later)}>later</button>
          </div>
        </>
      );
    case 'downloading':
      return (
        <>
          <p className="said">{step.pct < 100 ? `getting the new me… ${step.pct}%` : 'see you in a sec! ✨'}</p>
          <div className="progress"><i style={{ width: `${step.pct}%` }} /></div>
        </>
      );
    case 'failed':
      return (
        <>
          <p className="said">hmm, the update didn't work: {step.why}.</p>
          <div className="choices">
            <button type="button" className="yes" onClick={stop(go)}>try again</button>
            <button type="button" onClick={stop(later)}>later</button>
          </div>
        </>
      );
    case 'manual':
      return (
        <p className="said">
          i can't update myself from here, so i opened the download page. tip: keep me in your applications folder and
          next time i'll do it myself!
        </p>
      );
  }
}
