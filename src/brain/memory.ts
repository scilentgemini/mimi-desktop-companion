import { parseWhen, sayWhen } from './when';
import type { Action } from './actions';

// What Mimi remembers about the person she lives with: their name, things they've told her, notes, to-dos, reminders
// and project quests. Plain data, saved by the body wherever it keeps things (the desktop: a memory.json the person
// can open or wipe from the tray). Nothing here talks to a model: keeper.ts decides WHAT to keep, this decides HOW.

export type Fact = { id: string; text: string; at: number; when?: string; followUp?: number; followedUp?: boolean };
export type Note = { id: string; text: string; at: number };
export type Todo = { id: string; text: string; at: number; done?: number };
export type QuestStep = { text: string; doneAt?: number };
export type QuestWorkspace = { appId: string; appName: string; title: string };
export type Quest = { id: string; title: string; at: number; steps: QuestStep[]; outline?: string[]; workspace?: QuestWorkspace; pausedAt?: number; done?: number };
export type ProjectPlan = { title: string; outline: string[]; steps: string[] };
export type Reminder = { id: string; what: string; due: number; at: number; done?: number };
export type MemoryData = { version: 1; name?: string; facts: Fact[]; notes: Note[]; todos: Todo[]; reminders: Reminder[]; quests: Quest[] };

/**
 * What a message changed. `said`: for her language model ("you set a reminder for …"), so it confirms truthfully.
 * `confirm`: the same in her own voice, used when the model forgets to say it.
 */
export type Kept = { said: string; confirm: string; problem?: boolean; questEvent?: 'step' | 'complete' };

/** What keeper.ts extracted from one message. */
export type Extracted = {
  name: string | null;
  facts: { fact: string; when: string | null }[];
  reminder: { what: string; when: string } | null;
  note: string | null;
  todo: string | null;
  done_todo: string | null;
  planning: ProjectPlan | null;
  planning_question: string | null;
  quest: { title: string; steps: string[] } | null;
  done_quest_step: string | null;
  forget: string | null;
  /** Something to do on the computer (actions.ts), if the message asked for it. Memory ignores it. */
  action?: Action | null;
  /** One short question when a clearly requested computer action needs an essential detail. */
  action_question?: string | null;
};

const MAX_FACTS = 200; // a long friendship, but not a diary
const id = () => crypto.randomUUID();
const empty = (): MemoryData => ({ version: 1, facts: [], notes: [], todos: [], reminders: [], quests: [] });

export class Memory {
  data: MemoryData;
  constructor(saved?: MemoryData | null) {
    this.data = saved?.version === 1 ? clean(saved) : empty();
  }

  /** Keep what keeper.ts found in `message`. Returns what changed, for her reply. */
  apply(x: Extracted, now = new Date(), message = ''): Kept[] {
    const kept: Kept[] = [];
    const t = now.getTime();
    // A name only counts when the message introduces *them* ("my name is sam", "i'm sam", "call me sam"): the form
    // once took "my cat is called pixel" as their name.
    if (x.name && x.name.length < 40 && introduces(message, x.name)) {
      this.data.name = x.name.trim();
      kept.push({ said: `their name is ${this.data.name}`, confirm: `nice to meet you, ${this.data.name}!` });
    }
    for (const f of x.facts ?? []) {
      const text = f.fact?.trim();
      if (!text || this.data.facts.some((o) => same(o.text, text))) continue;
      // Something with a date ("deadline on friday") gets a follow-up: she'll ask how it went afterwards. If the
      // form left the date out, the person's own words may still have one.
      const when = (f.when ? parseWhen(f.when, now, 17) : null) ?? (x.facts.length === 1 ? parseWhen(message, now, 17) : null);
      if (!f.when && when) f.when = sayWhen(when.at, now);
      const followUp = when ? when.at.getTime() + (when.hasTime ? 2 * 3_600_000 : 0) : undefined;
      this.data.facts.push({ id: id(), text, at: t, when: f.when ?? undefined, followUp });
      kept.push({ said: `you'll remember: ${text}${f.when ? ` (${f.when})` : ''}`, confirm: "i'll remember that." });
    }
    if (this.data.facts.length > MAX_FACTS) this.data.facts.splice(0, this.data.facts.length - MAX_FACTS);
    if (x.reminder?.what) {
      const when = parseWhen(x.reminder.when ?? '', now);
      if (when && when.at.getTime() > t) {
        this.data.reminders.push({ id: id(), what: x.reminder.what.trim(), due: when.at.getTime(), at: t });
        kept.push({ said: `you set a reminder for ${sayWhen(when.at, now)}: ${x.reminder.what}`, confirm: `okay! i'll remind you at ${sayWhen(when.at, now)}: ${x.reminder.what}.` });
      } else {
        kept.push({ said: `they asked to be reminded to ${x.reminder.what}, but you couldn't tell when; ask them when (for example "in 20 minutes" or "at 3pm")`, confirm: `sure, but when should i remind you? like "in 20 minutes" or "at 3pm".`, problem: true });
      }
    }
    if (x.note?.trim()) {
      this.data.notes.push({ id: id(), text: x.note.trim(), at: t });
      kept.push({ said: `you saved a note: ${x.note.trim()}`, confirm: 'noted!' });
    }
    if (x.todo?.trim() && !this.openTodos().some((o) => same(o.text, x.todo!))) {
      this.data.todos.push({ id: id(), text: x.todo.trim(), at: t });
      kept.push({ said: `you added a to-do: ${x.todo.trim()}`, confirm: `added to your list: ${x.todo.trim()}.` });
    }
    if (x.quest) {
      const quest = this.startQuest(x.quest, now);
      if (quest) kept.push({ said: `you started a quest for ${quest.title}`, confirm: `quest started: ${quest.title}. first up: ${quest.steps[0].text}.` });
    }
    if (x.done_quest_step) {
      const quest = this.currentQuest();
      if (!quest) {
        kept.push({ said: 'there is no active quest step to complete', confirm: "i don't have an active quest right now.", problem: true });
      } else {
        const numbered = /\b(?:step|number)\s*(\d+)\b/i.exec(x.done_quest_step);
        const candidate = numbered ? quest.steps[Number(numbered[1]) - 1] : closest(quest.steps.filter((step) => step.doneAt === undefined), x.done_quest_step, (step) => step.text);
        const step = candidate && candidate.doneAt === undefined ? candidate : null;
        if (!step) {
          kept.push({ said: `you said you finished a step in "${quest.title}", but the step wasn't clear`, confirm: 'which quest step did you finish?', problem: true });
        } else {
          step.doneAt = t;
          const complete = quest.steps.every((item) => item.doneAt !== undefined);
          if (complete) quest.done = t;
          const next = quest.steps.find((item) => item.doneAt === undefined);
          kept.push({
            said: `you finished "${step.text}" in the quest "${quest.title}"${complete ? '; the quest is complete' : ''}`,
            confirm: complete ? `quest complete: ${quest.title}! nicely done.` : `step complete! ${next?.text ? `next up: ${next.text}.` : ''}`,
            questEvent: complete ? 'complete' : 'step',
          });
        }
      }
    }
    if (x.done_todo) {
      const todo = closest(this.openTodos(), x.done_todo, (o) => o.text);
      if (todo) {
        todo.done = t;
        kept.push({ said: `you ticked off their to-do: ${todo.text}`, confirm: `ticked off: ${todo.text}. nice!` });
      }
    }
    if (x.forget) {
      const fact = closest(this.data.facts, x.forget, (o) => o.text);
      if (fact) {
        this.data.facts = this.data.facts.filter((o) => o !== fact);
        kept.push({ said: `you forgot: ${fact.text}`, confirm: 'okay, forgotten.' });
      }
    }
    return kept;
  }

  openTodos() { return this.data.todos.filter((o) => !o.done); }
  currentQuest() { return [...this.data.quests].reverse().find((q) => q.done === undefined && q.pausedAt === undefined && q.steps.some((step) => step.doneAt === undefined)) ?? null; }
  pausedQuest() { return [...this.data.quests].reverse().find((q) => q.done === undefined && q.pausedAt !== undefined && q.steps.some((step) => step.doneAt === undefined)) ?? null; }
  latestQuest() { return this.data.quests[this.data.quests.length - 1] ?? null; }
  workStep(target: string) {
    const quest = this.currentQuest();
    if (!quest) return null;
    const unfinished = quest.steps.flatMap((step, index) => step.doneAt === undefined ? [{ step, index }] : []);
    if (!unfinished.length) return null;
    const query = normalizeWords(target);
    if (!query || /^(?:(?:the )?(?:next|current|first) (?:step|task)|(?:next|current|first)|this|that|it|(?:the|my) (?:project|quest))$/.test(query)) {
      return unfinished[0];
    }
    const number = /\b(?:step|task|number)\s+(\d+)\b/.exec(query);
    if (number) {
      const index = Number(number[1]) - 1;
      return unfinished.find((item) => item.index === index) ?? null;
    }
    const title = normalizeWords(quest.title);
    if (query === title || (query.length >= 5 && (query.includes(title) || title.includes(query)))) return unfinished[0];
    const exact = unfinished.filter(({ step }) => normalizeWords(step.text) === query);
    if (exact.length === 1) return exact[0];
    if (query.split(' ').filter(Boolean).length < 2) return null;
    const ranked = unfinished
      .map((item) => ({ ...item, score: overlap(item.step.text, target) }))
      .sort((a, b) => b.score - a.score);
    return ranked[0]?.score >= 0.75 && ranked[0].score - (ranked[1]?.score ?? 0) >= 0.2
      ? { step: ranked[0].step, index: ranked[0].index }
      : null;
  }
  setWorkspace(questId: string, value: QuestWorkspace) {
    const quest = this.data.quests.find((item) => item.id === questId);
    if (!quest) return false;
    const appId = typeof value?.appId === 'string' ? value.appId.trim().slice(0, 200) : '';
    const appName = typeof value?.appName === 'string' ? value.appName.trim().slice(0, 100) : '';
    const title = typeof value?.title === 'string' ? value.title.trim().slice(0, 500) : '';
    if (!appId || !appName || !title) return false;
    quest.workspace = { appId, appName, title };
    return true;
  }
  startQuest(plan: { title: string; steps: string[]; outline?: string[] }, now = new Date()): Quest | null {
    const title = typeof plan.title === 'string' ? plan.title.trim().slice(0, 160) : '';
    const steps = Array.isArray(plan.steps) ? plan.steps.map((step) => (typeof step === 'string' ? step.trim().slice(0, 180) : '')).filter(Boolean) : [];
    if (title.length < 3 || steps.length < 2 || steps.length > 6) return null;
    const outline = Array.isArray(plan.outline) ? plan.outline.map((item) => (typeof item === 'string' ? item.trim().slice(0, 180) : '')).filter(Boolean).slice(0, 5) : [];
    const t = now.getTime();
    const current = this.currentQuest();
    if (current) current.pausedAt = t;
    const quest = { id: id(), title, at: t, steps: steps.map((text) => ({ text })), outline: outline.length ? outline : undefined };
    this.data.quests.push(quest);
    return quest;
  }
  pauseQuest(now = Date.now()) {
    const quest = this.currentQuest();
    if (quest) quest.pausedAt = now;
    return quest;
  }
  resumeQuest() {
    const current = this.currentQuest();
    if (current) return current;
    const quest = this.pausedQuest();
    if (quest) delete quest.pausedAt;
    return quest ?? null;
  }
  upcoming(now = Date.now()) { return this.data.reminders.filter((r) => !r.done && r.due > now).sort((a, b) => a.due - b.due); }
  dueReminders(now = Date.now()) { return this.data.reminders.filter((r) => !r.done && r.due <= now); }
  /** Things she'd like to ask about: dated facts whose moment has passed (within the last 3 days). */
  dueFollowUps(now = Date.now()) {
    return this.data.facts.filter((f) => f.followUp && !f.followedUp && f.followUp <= now && now - f.followUp < 3 * 86_400_000);
  }

  /** What she remembers, as lines for her prompt. Newest facts first; kept short for a small model. */
  promptNote(now = new Date()): string {
    const d = this.data;
    const lines: string[] = [];
    lines.push(d.name ? `Your friend's name is ${d.name}.` : "You don't know your friend's name yet: never guess or make one up.");
    const facts = [...d.facts].reverse().slice(0, 12);
    if (facts.length) lines.push(`Things you remember about them: ${facts.map((f) => f.text + (f.when ? ` (${f.when})` : '')).join('; ')}.`);
    const todos = this.openTodos().slice(-6);
    if (todos.length) lines.push(`Their open to-dos: ${todos.map((o) => o.text).join('; ')}.`);
    const quest = this.currentQuest();
    if (quest) {
      const next = quest.steps.findIndex((step) => step.doneAt === undefined);
      lines.push(`Their current quest is "${quest.title}" (${quest.steps.filter((step) => step.doneAt !== undefined).length}/${quest.steps.length} steps done). The next step is "${quest.steps[next]?.text}".`);
      if (quest.outline?.length) lines.push(`Its outline is: ${quest.outline.join('; ')}.`);
    } else {
      const paused = this.pausedQuest();
      if (paused) {
        lines.push(`Their latest quest, "${paused.title}", is paused.`);
        if (paused.outline?.length) lines.push(`Its outline is: ${paused.outline.join('; ')}.`);
      }
    }
    const notes = d.notes.slice(-4);
    if (notes.length) lines.push(`Their latest notes: ${notes.map((n) => n.text).join('; ')}.`);
    const soon = this.upcoming(now.getTime()).slice(0, 3);
    if (soon.length) lines.push(`Reminders you've set: ${soon.map((r) => `${r.what} at ${sayWhen(new Date(r.due), now)}`).join('; ')}.`);
    return lines.join(' ');
  }

  forgetEverything() { this.data = empty(); }

  /**
   * Her saved memory arrived (loading is asynchronous). Anything kept in the meantime is added on top of it, not
   * thrown away, and the saved memory isn't replaced by the near-empty one she started with.
   */
  mergeLoaded(saved: MemoryData) {
    const early = this.data;
    const loaded = new Memory(saved).data;
    const add = <T extends { id: string }>(base: T[], extra: T[]) => [...base, ...extra.filter((e) => !base.some((b) => b.id === e.id))];
    this.data = {
      ...loaded,
      name: early.name ?? loaded.name,
      facts: add(loaded.facts, early.facts),
      notes: add(loaded.notes, early.notes),
      todos: add(loaded.todos, early.todos),
      reminders: add(loaded.reminders, early.reminders),
      quests: add(loaded.quests, early.quests),
    };
  }
}

/** Does `message` introduce the speaker as `name`? ("my name is X", "i'm X", "call me X", "this is X", "it's X") */
function introduces(message: string, name: string): boolean {
  if (!message) return true; // no message to check against (e.g. tests): trust the form
  const m = message.toLowerCase(), n = name.toLowerCase().trim();
  const cue = /\b(my name(?:'s| is)|i am|i'm|im|call me|this is|it's|its|name's)\s+/g;
  for (let hit = cue.exec(m); hit; hit = cue.exec(m)) {
    if (m.slice(hit.index + hit[0].length).startsWith(n)) return true;
  }
  return false;
}

/**
 * Keep only entries that make sense. memory.json can be opened and edited from the tray, so one slip
 * ("facts": [42], a fact without its text, a reminder whose time isn't a number) must not put "undefined" into her
 * prompt or make a reminder misfire: invalid entries are dropped, missing ids and dates are filled in.
 */
function clean(d: MemoryData): MemoryData {
  const obj = (x: unknown): x is Record<string, unknown> => !!x && typeof x === 'object' && !Array.isArray(x);
  const text = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null);
  const num = (v: unknown, fallback: number) => (typeof v === 'number' && Number.isFinite(v) ? v : fallback);
  const list = (v: unknown) => (Array.isArray(v) ? v.filter(obj) : []);
  const base = (e: Record<string, unknown>) => ({ id: text(e.id) ?? id(), at: num(e.at, 0) });
  const when = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);
  const quests: Quest[] = [];
  for (const e of list(d.quests)) {
    const title = text(e.title);
    const workspace = obj(e.workspace) ? {
      appId: text(e.workspace.appId)?.slice(0, 200),
      appName: text(e.workspace.appName)?.slice(0, 100),
      title: text(e.workspace.title)?.slice(0, 500),
    } : null;
    const outline = Array.isArray(e.outline)
      ? e.outline.map(text).filter((item): item is string => !!item).map((item) => item.slice(0, 180)).slice(0, 5)
      : [];
    const steps: QuestStep[] = list(e.steps).filter((step) => text(step.text)).slice(0, 6)
      .map((step) => {
        const doneAt = when(step.doneAt);
        return doneAt === undefined ? { text: text(step.text)! } : { text: text(step.text)!, doneAt };
      });
    if (title && steps.length >= 2) {
      const done = when(e.done) ?? (steps.every((step) => step.doneAt !== undefined)
        ? Math.max(...steps.map((step) => step.doneAt!))
        : undefined);
      quests.push({
        ...base(e), title, steps, outline: outline.length ? outline : undefined,
        workspace: workspace?.appId && workspace.appName && workspace.title
          ? { appId: workspace.appId, appName: workspace.appName, title: workspace.title }
          : undefined,
        pausedAt: when(e.pausedAt), done,
      });
    }
  }
  return {
    version: 1,
    name: text(d.name) ?? undefined,
    facts: list(d.facts).filter((e) => text(e.text)).map((e) => ({
      ...base(e), text: text(e.text)!, when: text(e.when) ?? undefined, followUp: when(e.followUp), followedUp: e.followedUp === true || undefined,
    })),
    notes: list(d.notes).filter((e) => text(e.text)).map((e) => ({ ...base(e), text: text(e.text)! })),
    todos: list(d.todos).filter((e) => text(e.text)).map((e) => ({ ...base(e), text: text(e.text)!, done: when(e.done) })),
    reminders: list(d.reminders).filter((e) => text(e.what) && when(e.due) !== undefined).map((e) => ({
      ...base(e), what: text(e.what)!, due: e.due as number, done: when(e.done),
    })),
    quests,
  };
}

// Loose text matching for "done" and "forget": the person rarely repeats a to-do word for word.
const words = (s: string) => new Set(s.toLowerCase().replace(/[^a-z0-9 ]/g, ' ').split(/\s+/).filter((w) => w.length > 2));
const normalizeWords = (s: string) => s.toLowerCase().replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();
const same = (a: string, b: string) => overlap(a, b) > 0.8;
function overlap(a: string, b: string) {
  const A = words(a), B = words(b);
  if (!A.size || !B.size) return a.trim().toLowerCase() === b.trim().toLowerCase() ? 1 : 0;
  let hit = 0;
  for (const w of A) if (B.has(w)) hit++;
  return hit / Math.min(A.size, B.size);
}
function closest<T>(items: T[], text: string, key: (t: T) => string): T | null {
  let best: T | null = null, score = 0.5; // at least half the words must match
  for (const it of items) {
    const s = overlap(key(it), text);
    if (s > score) { score = s; best = it; }
  }
  return best;
}
