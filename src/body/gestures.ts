import type { Clip, MimiStage } from '../body/stage';
import type { Reaction } from '../brain/intent';
import type { Posture } from '../brain/behaviour';

// How Mimi's body plays what her brain decides. Her feelings live in src/brain/mood.ts; this only moves her.
export type LearningEvent =
  | { type: 'start' }
  | { type: 'pause' }
  | { type: 'think' } // working on a reply: eyes pulse, but whatever face she's making stays
  | { type: 'wipe' }
  | { type: 'tick' } // every few seconds while training
  | { type: 'act'; reaction: Reaction | null; target?: Element | null; interrupt?: boolean }; // one moment's reaction

// Test-loss levels that count as "a big step" (random guessing is ~4.0 for this alphabet).
const MILESTONES = [3.0, 2.6, 2.3, 2.1, 1.9, 1.7, 1.5];

/** What a test-loss checkpoint means to her: a big step, getting worse, or nothing special. */
export function checkpointSense(val: number, best: number, prevBest: number): 'milestone' | 'confused' | null {
  if (MILESTONES.some((m) => prevBest > m && best <= m)) return 'milestone';
  if (val > best + 0.15) return 'confused';
  return null;
}

export function reactTo(stage: MimiStage, e: LearningEvent) {
  switch (e.type) {
    case 'start':
      stage.express(null);
      stage.think(true); // pulsing eyes + think clip: "working on it"
      break;
    case 'pause':
      stage.think(false);
      break;
    case 'think':
      stage.think(true); // the think clip is skipped if she's mid-wave; the pulsing eyes start right away
      break;
    case 'tick':
      stage.react('think'); // ignored if she is busy with another clip
      break;
    case 'wipe':
      stage.think(false);
      stage.express('wide', 900); // startled: her memory just vanished
      stage.react('ear_wiggle');
      break;
    case 'act': {
      // Things you do to her cut off whatever she was doing (interrupt); her own moments wait their turn.
      if (!e.reaction) break;
      const clip = e.reaction.clip as Clip | undefined;
      if (e.reaction.express !== undefined) stage.express(e.reaction.express, e.reaction.ms);
      if (clip && stage.has(clip)) stage.react(clip, e.interrupt ?? true);
      else if (e.target) stage.pointAt(e.target);
      break;
    }
  }
}

/** Her ongoing look from her mood. `thinking` keeps the pulsing training glow on top. */
export function carry(stage: MimiStage, p: Posture, thinking: boolean) {
  stage.glow(thinking ? 1.4 : p.glow);
  stage.drowsy(p.drowsy);
  stage.sleep(p.asleep);
  stage.smile(p.smile);
  stage.setPose({ follow: p.follow });
}
