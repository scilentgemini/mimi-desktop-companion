// "at 3pm", "in 20 minutes", "tomorrow at 9", "on friday", "next week" → a real moment. Hand-written on purpose:
// her small language model is good at copying the words someone used ("when": "tomorrow at 9") but not at doing
// calendar maths, so the model extracts the words and this turns them into a time, the same way every time.
// Returns null when it can't tell, and then Mimi asks instead of guessing.

const DAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
const NUMBER_WORDS: Record<string, number> = {
  a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
  fifteen: 15, twenty: 20, thirty: 30, forty: 40, 'forty-five': 45, fifty: 50, sixty: 60, few: 3, couple: 2,
};
const UNIT_MS: Record<string, number> = { min: 60_000, minute: 60_000, hour: 3_600_000, hr: 3_600_000, day: 86_400_000, week: 604_800_000 };
const PARTS_OF_DAY: Record<string, number> = { morning: 9, noon: 12, midday: 12, afternoon: 15, evening: 19, tonight: 20, night: 21 };

export type When = { at: Date; hasTime: boolean };

/** Parse when, relative to `now`. `defaultHour` is used for a day without a time ("friday" → friday at 9). */
export function parseWhen(input: string, now = new Date(), defaultHour = 9): When | null {
  const t = ` ${input.toLowerCase().replace(/[,.!?]/g, ' ').replace(/\s+/g, ' ').trim()} `;

  // "in 20 minutes", "in an hour", "in half an hour", "in a couple of hours"
  const rel = t.match(/ in (?:about |around )?(?:a )?(half an?|[\d.]+|[a-z-]+)(?: of)? (min|minute|hour|hr|day|week)s?\b/);
  if (rel) {
    const n = rel[1].startsWith('half') ? 0.5 : Number(rel[1]) || NUMBER_WORDS[rel[1]];
    if (n) return { at: new Date(now.getTime() + n * UNIT_MS[rel[2]]), hasTime: true };
  }
  if (/ in half an hour /.test(t)) return { at: new Date(now.getTime() + 1_800_000), hasTime: true };

  // The day: today unless a later day is named.
  const day = new Date(now);
  let dayNamed = false;
  if (/ (tomorrow|tmrw|tmr) /.test(t)) { day.setDate(day.getDate() + 1); dayNamed = true; }
  else if (/ next week /.test(t)) { day.setDate(day.getDate() + 7); dayNamed = true; }
  else if (/ next month /.test(t)) { day.setMonth(day.getMonth() + 1); dayNamed = true; }
  else {
    const named = DAYS.findIndex((d) => t.includes(` ${d} `) || t.includes(` ${d.slice(0, 3)} `));
    if (named >= 0) {
      let ahead = (named - now.getDay() + 7) % 7;
      if (ahead === 0 && !/ (today|tonight) /.test(t)) ahead = 7; // "friday" said on a friday means next friday
      day.setDate(day.getDate() + ahead);
      dayNamed = true;
    }
  }

  // The time: "at 3pm", "3:30", "15:00", "at 9", "noon", "this afternoon", "end of day".
  let hour: number | null = null, minute = 0, ampm: string | null = null, named = false; // named: "noon", "evening"…
  // The number that IS the time: one with a cue of its own ("at 3", "3pm", "4:30"). Checking for a cue anywhere and
  // then reading the first number made "call 2 people at 3pm" a 2 o'clock reminder.
  let clock: RegExpMatchArray | null = null;
  for (const c of t.matchAll(/ (at |by |around )?(\d{1,2})(?::(\d{2}))? ?(am|pm|a m|p m)?(?= )/g)) {
    if (c[1] || c[3] || c[4]) { clock = [c[0], c[2], c[3], c[4]] as unknown as RegExpMatchArray; break; }
  }
  if (clock) {
    hour = Number(clock[1]);
    minute = Number(clock[2] ?? 0);
    ampm = clock[3]?.replace(' ', '') ?? null;
    if (hour > 23 || minute > 59) return null;
    if (ampm === 'pm' && hour < 12) hour += 12;
    if (ampm === 'am' && hour === 12) hour = 0;
  } else if (/ end of (the )?day /.test(t)) {
    hour = 17;
  } else {
    const part = Object.keys(PARTS_OF_DAY).find((p) => t.includes(` ${p} `));
    if (part) { hour = PARTS_OF_DAY[part]; named = true; }
  }

  if (hour === null && !dayNamed) {
    if (/ (today|later) /.test(t)) return { at: new Date(now.getTime() + 2 * 3_600_000), hasTime: false };
    return null; // nothing we recognise: ask rather than guess
  }

  const at = new Date(day);
  at.setHours(hour ?? defaultHour, minute, 0, 0);
  // "at 3" without am/pm: the next 3 o'clock that's still ahead (3pm when it's already past 3am).
  if (hour !== null && !ampm && !named && hour <= 12 && at <= now) {
    const later = new Date(at.getTime() + 12 * 3_600_000);
    if (later > now && !dayNamed) return { at: later, hasTime: true };
  }
  // A time that's already passed today means tomorrow.
  if (at <= now && !dayNamed) at.setDate(at.getDate() + 1);
  return { at, hasTime: hour !== null };
}

/** "3:00 pm today", "9:00 am tomorrow", "friday 9:00 am": how Mimi says a time back to you. */
export function sayWhen(at: Date, now = new Date()): string {
  const time = at.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }).toLowerCase();
  const days = Math.round((startOfDay(at) - startOfDay(now)) / 86_400_000);
  if (days === 0) return `${time} today`;
  if (days === 1) return `${time} tomorrow`;
  if (days < 7) return `${DAYS[at.getDay()]} at ${time}`;
  return `${at.toLocaleDateString('en-US', { month: 'short', day: 'numeric' }).toLowerCase()} at ${time}`;
}

const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
