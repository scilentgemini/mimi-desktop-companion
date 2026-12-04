import { useEffect, useRef } from 'react';
import { createMimiStage, type MimiStage } from './stage';

type Props = {
  onStage: (s: MimiStage | null) => void;
  className?: string;
  /** Clicked. Without it she reacts by herself with a random friendly clip. */
  onPoke?: () => void;
  /** Spun around by dragging. */
  onDrag?: () => void;
  /** The cursor came over her. */
  onNear?: () => void;
  /** Press-and-drag spins her (default). The desktop body turns it off: there, dragging carries her around. */
  dragSpin?: boolean;
};

// Mounts Mimi's three.js body into a div. `onStage` receives the stage once the model has loaded.
export function MimiView({ onStage, className, dragSpin = true, ...senses }: Props) {
  const host = useRef<HTMLDivElement>(null);
  const onStageRef = useRef(onStage);
  onStageRef.current = onStage;
  const sensesRef = useRef(senses); // latest callbacks without re-creating the stage
  sensesRef.current = senses;

  useEffect(() => {
    const el = host.current!;
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const stage = createMimiStage(el, { reduced, dragSpin, onReady: () => onStageRef.current(stage) });
    const click = () => {
      const s = sensesRef.current;
      if (stage.justDragged()) s.onDrag?.();
      else if (s.onPoke) s.onPoke();
      else stage.react();
    };
    const near = () => sensesRef.current.onNear?.();
    el.addEventListener('click', click);
    el.addEventListener('pointerenter', near);
    return () => {
      el.removeEventListener('click', click);
      el.removeEventListener('pointerenter', near);
      stage.dispose();
      onStageRef.current(null);
    };
  }, [dragSpin]);

  return <div ref={host} className={className} aria-label="Mimi, a little white robot with a mauve visor" role="img" />;
}
