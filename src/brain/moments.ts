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

/**
 * "what time is it?", "what's the date?", "what day is it today?": answered from the computer's clock by code.
 * Instant and always right; a model only knows the time if it's told, and once read "what time is it?" as a
 * battery check. Returns null for anything else ("do you have time for a chat?" isn't asking the time).
 */
export function answerClock(message: string, now = new Date()): string | null {
  const m = message.toLowerCase().replace(/[’']/g, '').replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();
  const time = now.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }).toLowerCase();
  const day = now.toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'long' }).toLowerCase();
  if (/^(mimi )?(hey |hi )?(mimi )?(what time is it|whats the time|what is the time|do you know (what time it is|the time)|time please|got the time)( now| right now)?( mimi)?$/.test(m)) {
    return `it's ${time}!`;
  }
  const futureTime = m.match(/^(mimi )?what time (?:will it be|is it) in (\d{1,4}) (hours?|minutes?)( mimi)?$/);
  if (futureTime) {
    const amount = Number(futureTime[2]);
    const minutes = amount * (futureTime[3].startsWith('hour') ? 60 : 1);
    if (minutes <= 1440) {
      const later = new Date(now);
      later.setMinutes(later.getMinutes() + minutes);
      return `it'll be ${later.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }).toLowerCase()}.`;
    }
  }
  if (/^(mimi )?(whats|what is) (the date|todays date|the date today)( today)?( mimi)?$|^(mimi )?what day is (it|today)( today)?( mimi)?$/.test(m)) {
    return `it's ${day}!`;
  }
  if (/^(mimi )?(hey |hi )?(mimi )?(what (day|date) (is|was) (tomorrow|yesterday)|whats (the )?(day|date) (tomorrow|yesterday)|what is (the )?(day|date) (tomorrow|yesterday)|whats (tomorrow|yesterday)s date|what is (tomorrow|yesterday)s date)( mimi)?$/.test(m)) {
    const offset = /\btomorrow(?:s)?\b/.test(m) ? 1 : -1;
    const relative = new Date(now);
    relative.setDate(relative.getDate() + offset);
    const date = relative.toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'long' }).toLowerCase();
    return `it's ${date}!`;
  }
  const future = m.match(/^(mimi )?(?:what (day|date) is in (\d{1,4}) days|whats (the )?(day|date) in (\d{1,4}) days|what is (the )?(day|date) in (\d{1,4}) days|what (day|date) is (\d{1,4}) days from now)( mimi)?$/);
  const days = Number(future?.[3] ?? future?.[6] ?? future?.[9] ?? future?.[11]);
  if (future && days <= 3650) {
    const relative = new Date(now);
    relative.setDate(relative.getDate() + days);
    const date = relative.toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'long' }).toLowerCase();
    return `it's ${date}!`;
  }
  return null;
}
