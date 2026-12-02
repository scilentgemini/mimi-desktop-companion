// Little things Mimi says on her own, at the right moment of the day. Core logic, no page: any body asks
// "is there something to say now?" and shows the line however it shows speech.
// Fixed lines (not her chat-brain) on purpose: these must always make sense, and her brain is still learning.
// Written in her alphabet (lowercase, simple punctuation), so they look like her.

export type Moment = 'morning' | 'missed' | 'back' | 'late' | 'lunch';

const LINES: Record<Moment, string[]> = {
  morning: ['good morning!', 'morning! ready when you are.', 'oh, good morning. i was just waking up too.'],
  missed: ["you're back! i missed you.", 'there you are! it was quiet without you.'],
  back: ['welcome back.', 'oh hi again!', 'back already?'],
  late: ["it's getting late... don't stay up too long.", 'past bedtime, you know. mine too.'],
  lunch: ['lunch time? robots only need electricity.'],
};

const KEY = 'mimi-moments'; // which moments she already had today, so she doesn't repeat herself
const today = (now: number) => new Date(now).toDateString();

function load(): Record<string, string> {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? '{}');
  } catch {
    return {};
  }
}

/** Once-a-day moments: returns a line the first time today, null after. */
function once(m: Moment, now: number): string | null {
  const seen = load();
  if (seen[m] === today(now)) return null;
  seen[m] = today(now);
  try {
    localStorage.setItem(KEY, JSON.stringify(seen));
  } catch {
    // no storage: she may repeat herself, no harm
  }
  return pick(LINES[m]);
}

/** You came back after `awayMs`. */
export function onReturn(awayMs: number, now = Date.now()): string | null {
  const hour = new Date(now).getHours();
  if (hour >= 5 && hour < 11) {
    const line = once('morning', now);
    if (line) return line;
  }
  if (awayMs > 24 * 3600_000) return pick(LINES.missed);
  if (awayMs > 20 * 60_000) return pick(LINES.back);
  return null; // a short break isn't worth a word: the wave says enough
}

/** Checked about once a minute while you're at the computer. */
export function onTheHour(now = Date.now()): string | null {
  const d = new Date(now), hour = d.getHours();
  if (hour >= 23 || hour < 4) return once('late', now);
  if (hour === 12 && d.getMinutes() >= 30) return once('lunch', now);
  return null;
}

function pick<T>(xs: T[]): T {
  return xs[Math.floor(Math.random() * xs.length)];
}
