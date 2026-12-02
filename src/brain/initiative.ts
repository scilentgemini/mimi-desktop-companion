import type { Fact, Memory } from './memory';
import { appTopic, type CurrentApp } from './apps';

// When Mimi speaks first, and about what. Companions that talk too much are worse than ones that never do, so
// she needs three things at once: you're here but not busy (paused, not typing), she actually wants company (her
// company drive), and it's been a while since you last talked. She has something better to say when she can:
// asking how a thing you told her went beats small talk.

export type InitiativeInput = {
  now: number;
  idleSec: number; // seconds since any input: >= a few means you've paused, but you're still around
  focus: number; // 0..1 typing rhythm
  asleep: boolean;
  locked: boolean;
  busy: boolean; // chatting, replying, or something already in her bubble
  company: number; // her company drive, 0..1
  lastTalkAt: number; // last time you two talked (either of you started it)
  todayCount: number; // how many times she's started a conversation today
  quiet: boolean; // you're in a call, presenting or watching something (apps.ts isQuietApp)
};

const MAX_PER_DAY = 8;
const MIN = 60_000;

/** Is now a good moment for her to say something? `followUpDue`: she has something to ask about. */
export function goodMoment(i: InitiativeInput, followUpDue: boolean): boolean {
  if (i.asleep || i.locked || i.busy || i.quiet || i.todayCount >= MAX_PER_DAY) return false;
  if (i.idleSec < 4 || i.idleSec > 240 || i.focus > 0.25) return false; // typing right now, or not at the computer
  const hour = new Date(i.now).getHours();
  if (hour < 8 || hour >= 23) return false; // no chit-chat at night
  // The more she wants company, the sooner she speaks: 40 min after your last chat when she's content, 15 when
  // she's been missing you; 10 when she has something to follow up on.
  const wait = followUpDue ? 10 * MIN : (40 - 25 * i.company) * MIN;
  if (i.now - i.lastTalkAt < wait) return false;
  // And not like clockwork: checked every ~15 s, so a small chance each time spreads it over a few minutes.
  const chance = followUpDue ? 0.5 : 0.15 + 0.35 * i.company * i.company;
  return Math.random() < chance;
}

export type Topic = { topic: string; fallback: string; followUp?: Fact };

/** What to talk about, for her language model (`topic`), with a fixed line for when there's no model (`fallback`). */
export function pickTopic(memory: Memory, now = new Date(), app: CurrentApp | null = null): Topic {
  const followUp = memory.dueFollowUps(now.getTime())[0];
  if (followUp) {
    return { topic: `ask how this went: "${followUp.text}"${followUp.when ? ` (${followUp.when})` : ''}`, fallback: 'hey, how did that thing go?', followUp };
  }
  const r = Math.random();
  const todos = memory.openTodos();
  if (todos.length && r < 0.2) {
    const t = todos[Math.floor(Math.random() * todos.length)];
    return { topic: `gently ask whether they got to their to-do "${t.text}", without nagging`, fallback: `did you get to "${t.text}" yet? no pressure.` };
  }
  if (!memory.data.name && r < 0.45) {
    return { topic: 'you realise you never asked their name: ask it, in a friendly curious way', fallback: "hey, i never asked: what's your name?" };
  }
  const facts = memory.data.facts;
  if (facts.length && r < 0.6) {
    const f = facts[Math.floor(Math.random() * facts.length)];
    return { topic: `bring up something you remember about them and ask about it: "${f.text}"`, fallback: "i was just thinking about something you told me. how's it going?" };
  }
  // After the facts, not before: checked first, the app's wider range (r < 0.75) took every roll the facts would
  // have had, and she never brought up anything you told her while you were in an app.
  const onApp = appTopic(app, now.getTime()); // "how's the coding going?" after a while in one app
  if (onApp && r < 0.75) return onApp;
  const h = now.getHours();
  const part = h < 12 ? 'morning' : h < 17 ? 'afternoon' : 'evening';
  const options: Topic[] = [
    { topic: `ask how their ${part} is going`, fallback: `how's your ${part} going?` },
    { topic: 'ask what they are working on, curious', fallback: 'whatcha working on?' },
    { topic: 'say how you are feeling right now and ask how they feel', fallback: "i'm feeling chatty. how are you doing?" },
    { topic: `it's ${now.toLocaleDateString('en-US', { weekday: 'long' }).toLowerCase()}: say something about the day and ask about theirs`, fallback: 'how is your day treating you?' },
  ];
  return options[Math.floor(Math.random() * options.length)];
}
