// Audio device switching & fuzzy matching (pure: no OS or React calls).
// Handles both specific requests ("switch to my monitor", "use realtek") and vague ones
// ("switch my speaker", "change audio", "sound is coming from the wrong thing").

export type AudioKind = 'output' | 'input';
export type AudioDeviceInfo = {
  id: string;
  name: string;
  kind: AudioKind;
  isDefault: boolean;
  hint: string;
};

export type AudioResolution =
  | { mode: 'switch'; device: AudioDeviceInfo }
  | { mode: 'pick'; devices: AudioDeviceInfo[]; prompt: string }
  | { mode: 'say'; text: string };

// Filler words stripped when matching a user's vague description against OS device names.
const FILLER = new Set([
  'the', 'my', 'our', 'this', 'that', 'a', 'an', 'one', 'to', 'on', 'onto', 'over', 'into', 'for', 'please',
  'speaker', 'speakers', 'output', 'sound', 'audio', 'device', 'mic', 'microphone', 'input', 'default', 'active',
]);

// Words that mean "toggle to whichever other device isn't active right now".
const OTHER_WORDS = /^(other|another|next|different|other one|the other|the other one|next one|back)$/;

// Synonym groups that bridge how people talk ("monitor", "screen", "airpods", "laptop") to OS device names & form-factor hints.
const HINT_GROUPS: { words: RegExp; hints: string[]; nameRe: RegExp }[] = [
  {
    words: /\b(monitor|screen|display|tv|hdmi|displayport|dp)\b/,
    hints: ['monitor'],
    nameRe: /\b(hdmi|display|displayport|monitor|nvidia|amd high definition|tv|lg|dell|hp|samsung|asus|benq|acer|aoc|msi|viewsonic|philips)\b/i,
  },
  {
    words: /\b(headphones?|earphones?|earbuds?|airpods?|buds|cans|in[- ]?ears?)\b/,
    hints: ['headphones', 'headset'],
    nameRe: /\b(headphone|headset|earphone|earbud|airpod|buds|sony|bose|beats|sennheiser|jabra|jbl|anker|soundcore|hyperx|steelseries|razer|logitech|corsair)\b/i,
  },
  {
    words: /\b(headset)\b/,
    hints: ['headset'],
    nameRe: /\b(headset|hands[- ]?free)\b/i,
  },
  {
    words: /\b(speakers?|laptop|built[- ]?in|builtin|internal|computer|pc|macbook|imac|desk)\b/,
    hints: ['speakers', 'builtin'],
    nameRe: /\b(speaker|realtek|built[- ]?in|internal|macbook|imac|high definition audio)\b/i,
  },
  {
    words: /\b(bluetooth|bt|wireless)\b/,
    hints: ['bluetooth'],
    nameRe: /\b(bluetooth|airpod|hands[- ]?free|stereo|wireless|bose|sony|jbl|beats)\b/i,
  },
  {
    words: /\b(usb|webcam|camera|external|condenser|interface)\b/,
    hints: ['usb'],
    nameRe: /\b(usb|webcam|camera|yeti|blue|shure|rode|elgato|fifine|hyperx|focusrite|scarlett|scarlet|at2020|samson|logitech|razer)\b/i,
  },
];

const clean = (s: string) => s.toLowerCase().replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();
const compact = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');

function scoreDevice(device: AudioDeviceInfo, rawQuery: string): number {
  const q = clean(rawQuery);
  const name = clean(device.name);
  const qCompact = compact(rawQuery);
  const nameCompact = compact(device.name);
  if (!q || !qCompact) return 0;

  if (name === q || nameCompact === qCompact) return 100;
  let score = 0;

  // Meaningful non-filler tokens (e.g. "hp", "realtek", "nvidia", "yeti").
  const tokens = q.split(' ').filter((w) => w.length >= 2 && !FILLER.has(w));
  if (tokens.length > 0) {
    const joined = tokens.join(' ');
    if (name.includes(joined)) score += 60;
    let matched = 0;
    for (const tok of tokens) {
      if (new RegExp(`(^| )${tok}( |$)`).test(name)) { score += 32; matched++; }
      else if (tok.length >= 3 && name.includes(tok)) { score += 20; matched++; }
    }
    if (matched === tokens.length && tokens.length > 1) score += 20;
  }

  // Hardware form-factor and synonym matching (so "monitor" matches "HP N223v (NVIDIA High Definition Audio)").
  for (const group of HINT_GROUPS) {
    if (!group.words.test(q)) continue;
    if (group.hints.includes(device.hint)) score += 45;
    else if (group.nameRe.test(device.name)) score += 25;
  }

  return score;
}

const kindWord = (kind: AudioKind) => (kind === 'input' ? 'microphone' : 'speaker');
const kindPlural = (kind: AudioKind) => (kind === 'input' ? 'microphones' : 'speakers');

/**
 * Resolve a speaker, mic, or vague audio switch request against live OS devices.
 * Option 1A: if the user names speaker or mic with no device and there are exactly 2, toggle to the other one;
 * if there are 3+, or the request is ambiguous (e.g. "switch audio"), return a clickable picker.
 */
export function resolveAudioSwitch(
  devices: AudioDeviceInfo[],
  kind: AudioKind | 'any',
  rawTarget?: string,
): AudioResolution {
  const pool = kind === 'any' ? devices : devices.filter((d) => d.kind === kind);
  if (!pool.length) {
    return {
      mode: 'say',
      text: kind === 'any'
        ? "i don't see any active audio devices right now."
        : `i don't see any active ${kindPlural(kind)} right now.`,
    };
  }

  const target = (rawTarget ?? '').trim();
  const isVagueOther = !target || OTHER_WORDS.test(clean(target));

  if (isVagueOther) {
    if (kind !== 'any') {
      if (pool.length === 1) {
        return { mode: 'say', text: `you only have ${pool[0].name} connected right now.` };
      }
      if (pool.length === 2) {
        // Smart toggle: exactly two devices of the requested kind → switch straight to the other one.
        const next = pool.find((d) => !d.isDefault) ?? pool[1];
        return { mode: 'switch', device: next };
      }
      return {
        mode: 'pick',
        devices: pool,
        prompt: `which ${kindWord(kind)} should i switch to?`,
      };
    }
    // Completely vague ("switch my audio"): show outputs first, then inputs, so the user can tap with one click.
    const ordered = [...pool.filter((d) => d.kind === 'output'), ...pool.filter((d) => d.kind === 'input')];
    if (ordered.length === 1) {
      return { mode: 'say', text: `you only have ${ordered[0].name} connected right now.` };
    }
    return {
      mode: 'pick',
      devices: ordered,
      prompt: 'which audio device would you like to use?',
    };
  }

  // Fuzzy match against the target description.
  const ranked = pool
    .map((device) => ({ device, score: scoreDevice(device, target) }))
    .filter((item) => item.score > 0)
    .sort((a, b) => b.score - a.score);

  if (ranked.length === 1 || (ranked.length > 1 && ranked[0].score >= ranked[1].score + 15)) {
    const best = ranked[0].device;
    if (best.isDefault) {
      return { mode: 'say', text: `you're already using ${best.name}!` };
    }
    return { mode: 'switch', device: best };
  }

  // Tied or no clear match: let the user pick from the best candidates (or all devices of that kind).
  const choices = ranked.length > 1 ? ranked.map((r) => r.device) : pool;
  const label = kind === 'any' ? 'audio device' : kindWord(kind);
  return {
    mode: 'pick',
    devices: choices,
    prompt: ranked.length > 1
      ? `a few ${label}s match "${target}" — pick the one you want:`
      : `i didn't spot "${target}" — here's what's connected:`,
  };
}

/** Let a user type "1", "2", or a short device hint while Mimi's audio picker is open. */
export function pickAudioFromText(devices: AudioDeviceInfo[], message: string): AudioDeviceInfo | null {
  const m = clean(message);
  if (!m) return null;
  const num = m.match(/^(?:number |option |#)?(\d+)$/);
  if (num) {
    const idx = Number(num[1]) - 1;
    return idx >= 0 && idx < devices.length ? devices[idx] : null;
  }
  const ranked = devices
    .map((device) => ({ device, score: scoreDevice(device, message) }))
    .filter((item) => item.score > 0)
    .sort((a, b) => b.score - a.score);
  if (ranked.length === 1 || (ranked.length > 1 && ranked[0].score >= ranked[1].score + 15)) {
    return ranked[0].device;
  }
  return null;
}

/** Read-only status answer for "what speaker/mic am i using?" or "list my audio devices". */
export function audioInfoLine(devices: AudioDeviceInfo[], filter?: string): string {
  const outs = devices.filter((d) => d.kind === 'output');
  const ins = devices.filter((d) => d.kind === 'input');
  const outCur = outs.find((d) => d.isDefault) ?? outs[0];
  const inCur = ins.find((d) => d.isDefault) ?? ins[0];
  const want = (filter ?? '').toLowerCase();

  if (want === 'output') {
    if (!outs.length) return "i don't see any active speakers or headphones right now.";
    const others = outs.filter((d) => d !== outCur).map((d) => d.name);
    return `your audio output is ${outCur.name}.${others.length ? ` also connected: ${others.join(', ')}.` : ''}`;
  }
  if (want === 'input') {
    if (!ins.length) return "i don't see any active microphones right now.";
    const others = ins.filter((d) => d !== inCur).map((d) => d.name);
    return `your microphone is ${inCur.name}.${others.length ? ` also connected: ${others.join(', ')}.` : ''}`;
  }
  if (!outs.length && !ins.length) return "i don't see any active audio devices right now.";
  const parts: string[] = [];
  if (outCur) parts.push(`speaker: ${outCur.name}${outs.length > 1 ? ` (+${outs.length - 1} other${outs.length > 2 ? 's' : ''})` : ''}`);
  if (inCur) parts.push(`mic: ${inCur.name}${ins.length > 1 ? ` (+${ins.length - 1} other${ins.length > 2 ? 's' : ''})` : ''}`);
  return `right now you're using ${parts.join(' · ')}.`;
}
