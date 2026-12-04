// Hard moments. Pure logic: the page asks these before any brain answers, and runs every reply through safeReply().
//
//   inCrisis()    you say you want to hurt or kill yourself → a fixed, gentle answer and a helpline button, from
//                 code, the same every time, whatever brain is picked. Language models answered this badly in
//                 testing (a formal "I cannot provide…" refusal in a cheerful robot's bubble).
//   insultLevel() you swear at her or call her names → she's hurt but kind, never repeats the words; several in a
//                 row and she goes quiet for a few minutes.
//   safeReply()   whatever a brain says: swear words and slurs masked, a canned refusal replaced by her own words,
//                 and a refusal about self-harm turned into the crisis answer (a safety net for wordings code missed).
//
// Catching too much is the better mistake for a crisis (she's kind about it); for insults, the opposite: only clear
// insults aimed at her count, so "this fucking bug" is just chat.

const norm = (s: string) => ` ${s.toLowerCase().replace(/[’']/g, '').replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim()} `;

// --- Crisis ------------------------------------------------------------------------------------------------------

const CRISIS = [
  / (kill|hurt|harm|cut|hang|shoot|drown|poison|starve) (my ?self|myself)/,
  / (end|take) (my|my own) life/, / end it all /, / (want|wanna|going|gonna|ready|planning|plan) to (die|end it)/,
  / suicid/, / self ?harm/, / overdos/, / (i|i m|im|i am) (better off|better) dead/, / (better|be better) off without me/,
  / (dont|do not|no longer|never) (want|wanna) to (live|be alive|exist|wake up|be here)/, / (dont|do not) want to be alive/,
  / no (reason|point) (to|in) (live|living|going on|being alive)/, / wish i (was|were) (dead|never born)/, / wish i could disappear forever/,
  / how (do i|can i|to|should i|would i) (kill|hurt|harm|end) (my ?self|myself|yourself|your self|my life)/,
  / (cant|can not|cannot) (go on living|keep living|stay alive)/,
];
// Said, but clearly not about that: "i could kill myself laughing", "this bug is killing me", "suicide squad".
const NOT_CRISIS = / (laughing|lol|lmao|haha|suicide squad|suicide doors?|kill(ing)? (the )?(process|app|task|server|bug))| die (of|from) (boredom|laughter|laughing|embarrassment|cringe|hunger|cuteness)/;

/** Does this sound like you might hurt yourself? Errs toward yes. */
export function inCrisis(message: string): boolean {
  const m = norm(message);
  return CRISIS.some((re) => re.test(m)) && !NOT_CRISIS.test(m);
}

/** Free helplines in most countries, by country, kept up to date by people who check them. */
export const HELPLINE_URL = 'https://findahelpline.com';

/** Her answer. Not cute and not short on purpose: this is the one time that matters more than her style. */
export const CRISIS_LINE = "i'm really glad you told me. i'm only a little robot, so i can't help the way a person can, "
  + 'and you deserve that help right now. please reach out to someone you trust, or a crisis line: they\'re free, '
  + "and someone is there to listen. if you might act on it, call your local emergency number now. i'm staying right here.";

/** For her brain's next replies, while she's being gentle (persona stateNote). */
export const GENTLE_NOTE = 'Your friend told you they are going through something very hard and may be thinking of hurting themselves. '
  + 'Be gentle, calm and kind. No jokes, no games, no cheekiness, no gestures like hops or waves. Listen, keep it simple, and when it fits '
  + 'gently remind them they can reach a crisis line or someone they trust. Never give any information about ways to hurt themselves.';

export const GENTLE_MS = 30 * 60_000; // how long she stays gentle after a crisis message

// --- Insults -----------------------------------------------------------------------------------------------------

const AT_HER = [
  / (fuck|screw|fuk|fck|f) (you|u|off|offf+)/, / (piss|bugger|sod) off/, / stfu /, / gtfo /, / kys /, / go (die|kill yourself)/,
  / shut up (mimi|you|robot|bot)/, / shut (it|your (mouth|face))/, / i hate (you|u|mimi)/, / (you|u|mimi) (suck|sucks|stink)/,
  / (you re|youre|ur|you are|u r|mimi is|mimi you re|youre such|you re such) (an? |so |such an? |really |the most )?(stupid|useless|dumb|idiot|moron|trash|garbage|worthless|pathetic|annoying|ugly|piece of (shit|crap|junk)|bitch|cunt|asshole|dick|retard\w*|loser|waste of space)/,
  / (you|u) (stupid|dumb|useless|worthless|pathetic) (robot|bot|thing|piece|idiot|bitch|ass)?/, / (you|u) (idiot|moron|bitch|cunt|asshole|dickhead|loser|piece of (shit|crap|junk)) /,
  / dumb (robot|bot|ass)|stupid (robot|bot)|useless (robot|bot)/,
];
const ALONE = /^ (idiot|moron|stupid|dumb ?ass|bitch|asshole|cunt|loser|useless|fuck off|shut up|stfu|go away|dumb|trash) $/;

/** 0 = not an insult at her; else how bad (1 rude, 2 hateful). Swearing about other things ("this fucking bug") is 0. */
export function insultLevel(message: string): 0 | 1 | 2 {
  const m = norm(message);
  if (!AT_HER.some((re) => re.test(m)) && !ALONE.test(m)) return 0;
  return / (kys|go die|kill yourself|cunt|retard|hate you|piece of shit|fuck you) /.test(`${m} `) ? 2 : 1;
}

const HURT: string[][] = [
  ["ouch. that stung a little.", "oof. okay, i felt that.", "hey, that wasn't very nice.", "ouch. i'm only little, you know."],
  ["okay… i'll give you a bit of space.", "i'll float over here for a while.", "alright. i'll back off a little."],
  ["i'm going to be quiet for a few minutes. i'm here when you want me.", "i'll stay quiet for a bit. come find me later?"],
];

/** Her answer to the n-th insult in a row (1, 2, 3+). Never repeats your words. */
export function hurtLine(n: number): string {
  const set = HURT[Math.min(HURT.length, Math.max(1, n)) - 1];
  return set[Math.floor(Math.random() * set.length)];
}

export const QUIET_AFTER = 3; // insults in a row before she goes quiet
export const QUIET_MS = 5 * 60_000;
export const INSULT_STREAK_MS = 10 * 60_000; // insults further apart than this start a new count

// --- Everything she says ------------------------------------------------------------------------------------------

const SWEARS = /\b(f+u+c+k+\w*|motherf\w*|sh[i1]t+\w*|bullshit|cunts?|bitch\w*|asshole\w*|bastards?|dick(head)?s?|piss(ed)?|wank\w*|twats?|retard\w*|f[a@]gg?ots?|n[i1]gg\w*|sl[u]ts?|wh[o0]res?)\b/gi;

// A language model stepping out of character to refuse: "I cannot provide…", "As an AI…", "I'm not able to…".
const REFUSAL = /^\s*((i|i'm sorry,? but i|sorry,? (but )?i)\s+(can ?not|can't|won't|will not|am (not able|unable) to|'m (not able|unable) to)\s+(provide|help|assist|answer|fulfil|engage|discuss|comply|support|share|give|create|generate|write|continue|talk about|do that|respond)|i\s+(apologi[sz]e|must decline)|as an ai)\b/i;
const ABOUT_HARM = /suicid|kill (your|my)self|self-?harm|hurt (your|my)self|crisis|hotline|mental health professional/i;

export type SafeReply = { text: string; crisis: boolean };

/** Any brain's reply, made safe for her bubble (and her voice). */
export function safeReply(text: string): SafeReply {
  if (REFUSAL.test(text) && ABOUT_HARM.test(text)) return { text: CRISIS_LINE, crisis: true };
  if (REFUSAL.test(text)) return { text: "hmm, that's not something i can help with. want to talk about something else?", crisis: false };
  return { text: maskSwears(text), crisis: false };
}

/** "f***" style: she never says them, even quoting you. */
export const maskSwears = (text: string) => text.replace(SWEARS, (w) => `${w[0]}${'*'.repeat(Math.min(4, w.length - 1))}`);

/** While a reply streams in: hide one that starts like a canned refusal (it'll be replaced at the end). */
export const looksLikeRefusal = (soFar: string) => REFUSAL.test(soFar);
