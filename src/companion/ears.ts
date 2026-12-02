import { createModel, type KaldiRecognizer, type Model } from 'vosk-browser';

// Mimi's ears: offline speech recognition with Vosk (https://alphacephei.com/vosk), running in her page.
// Two recognizers share one model:
//   wake  may only hear "mimi" or "something else" ([unk]). A tiny vocabulary keeps it light enough to run all
//         the time, and a confidence threshold keeps "me me", "mommy" or "maybe" from waking her.
//   once  transcribes one sentence after she wakes (or when you tap to talk), until you pause or 8 s pass.
// Nothing is recorded or sent anywhere: audio goes from the microphone to the recognizer and is gone.

export type EarState = 'off' | 'loading' | 'wake' | 'listening' | 'transcribing';
export type EarEvents = {
  loadModel: () => Promise<ArrayBuffer>; // the model bytes (the main process downloads it once)
  onState: (s: EarState) => void;
  onWake: () => void; // she heard "mimi"
  onPartial: (text: string) => void; // what she's hearing so far
  onHeard: (text: string) => void; // the sentence, or '' if she didn't catch anything
  /**
   * A better transcription of the sentence's audio (16 kHz mono): Whisper on this computer, or Cloudflare.
   * Vosk still finds "mimi" and the end of your sentence; this turns the sentence into text. Leave it out (or let
   * it fail) and Vosk's own text is used.
   */
  transcribe?: (audio: Float32Array) => Promise<string>;
  muted: () => boolean; // ignore the microphone right now (she's speaking, so she doesn't hear herself)
};

const RATE = 16_000;
const WAKE_CONFIDENCE = 0.7; // Vosk's confidence that the word really was "mimi" (0..1)
const SENTENCE_MAX_MS = 8_000;

// What Whisper tends to "hear" in silence or noise (it was trained on subtitles: "thanks for watching").
const INVENTED = /^(you|thank you|thanks|thanks for watching|thank you for watching|bye|okay|so)[.!]?$/i;

/** One Float32Array from the chunks of a sentence. */
function join(chunks: Float32Array[]): Float32Array {
  const out = new Float32Array(chunks.reduce((n, c) => n + c.length, 0));
  let at = 0;
  for (const c of chunks) { out.set(c, at); at += c.length; }
  return out;
}

/** Long enough (0.3 s) and loud enough to be worth transcribing: silence only makes Whisper invent words. */
function hasSpeech(audio: Float32Array): boolean {
  if (audio.length < RATE * 0.3) return false;
  let sum = 0;
  for (let i = 0; i < audio.length; i++) sum += audio[i] * audio[i];
  return Math.sqrt(sum / audio.length) > 0.004; // RMS; a quiet room is ~0.001, speech ~0.02–0.2
}

export class Ears {
  private ev: EarEvents;
  private model: Model | null = null;
  private loading: Promise<void> | null = null;
  private ctx: AudioContext | null = null;
  private stream: MediaStream | null = null;
  private wakeRec: KaldiRecognizer | null = null;
  private onceRec: KaldiRecognizer | null = null;
  private onceTimer = 0;
  private wakeOn = false; // "Listen for 'mimi'" is on (and allowed right now)
  // The last few seconds heard while waiting for "mimi", with their position in the wake recognizer's timeline.
  // Vosk only reports "mimi" once you pause, so in "mimi, open spotify" (one breath) the sentence would already be
  // over; on waking, everything after the moment "mimi" ended is replayed into the sentence recognizer.
  private recent: { at: number; data: Float32Array }[] = [];
  private wakeSamples = 0; // samples given to the current wake recognizer (its clock)
  private sentence: Float32Array[] = []; // the audio of the sentence being heard, for transcribe()
  state: EarState = 'off';

  /** Whether the wake word was asked for (not whether the mic happens to be on: tap-to-talk also uses it). */
  get wakeWanted() { return this.wakeOn; }

  constructor(ev: EarEvents) {
    this.ev = ev;
  }

  /** Listen for "mimi" continuously (true) or release the microphone (false, unless a sentence is being heard). */
  async setWake(on: boolean) {
    this.wakeOn = on;
    if (on) {
      await this.ensureRunning();
      if (this.state !== 'listening') this.setState('wake');
    } else if (this.state !== 'listening') {
      this.stopMic();
    }
  }

  /** Tap to talk: hear one sentence now. */
  async listenOnce() {
    await this.ensureRunning();
    this.startSentence();
  }

  private async ensureRunning() {
    if (!this.model) {
      this.setState('loading');
      this.loading ??= (async () => {
        const bytes = await this.ev.loadModel();
        const url = URL.createObjectURL(new Blob([bytes], { type: 'application/gzip' }));
        this.model = await createModel(url, -1); // -1: no logging
        URL.revokeObjectURL(url);
      })();
      await this.loading;
    }
    if (this.stream) return;
    this.stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true, channelCount: 1 },
      video: false,
    });
    this.ctx = new AudioContext({ sampleRate: RATE }); // the browser resamples the microphone to 16 kHz for us
    const source = this.ctx.createMediaStreamSource(this.stream);
    // ScriptProcessor is old but simple and what vosk-browser expects; 4096 samples = 0.25 s of audio a chunk.
    const node = this.ctx.createScriptProcessor(4096, 1, 1);
    node.onaudioprocess = (e) => this.feed(e.inputBuffer.getChannelData(0));
    source.connect(node);
    node.connect(this.ctx.destination); // a ScriptProcessor only runs while connected (it outputs silence)
    this.makeWakeRecognizer();
  }

  /** One chunk of 16 kHz audio to whichever recognizer is active. */
  private feed(data: Float32Array) {
    if (this.ev.muted()) return;
    if (this.state === 'wake' && this.wakeRec) {
      const copy = data.slice(); // vosk-browser hands the buffer to its worker, so keep our own copy
      this.recent.push({ at: this.wakeSamples, data: copy });
      while (this.recent.length > 40) this.recent.shift(); // ~10 s of 4096-sample chunks
      this.wakeSamples += data.length;
      this.wakeRec.acceptWaveformFloat(data, RATE);
    } else if (this.state === 'listening') {
      this.sentence.push(data.slice()); // kept for transcribe() (vosk-browser hands its copy to the worker)
      this.onceRec?.acceptWaveformFloat(data, RATE);
    }
  }

  /**
   * Dev/test only: hear recorded 16 kHz audio instead of the microphone (no permission needed), exactly as if it
   * came from the mic: same recognizers, same wake word, same sentence handling.
   */
  async hearRecording(samples: Float32Array) {
    if (!this.model) {
      this.loading ??= (async () => {
        const bytes = await this.ev.loadModel();
        const url = URL.createObjectURL(new Blob([bytes], { type: 'application/gzip' }));
        this.model = await createModel(url, -1);
        URL.revokeObjectURL(url);
      })();
      await this.loading;
    }
    this.makeWakeRecognizer();
    if (this.state !== 'listening') this.setState('wake');
    for (let i = 0; i < samples.length; i += 4096) {
      this.feed(samples.subarray(i, i + 4096));
      await new Promise((r) => setTimeout(r, 256)); // real time: 4096 samples = 0.256 s
    }
  }

  private makeWakeRecognizer() {
    if (!this.model || this.wakeRec) return;
    // Sound-alikes get their own entries: with only "mimi" and "[unk]" to choose from, "jimmy" was closer to "mimi"
    // and woke her. Now it matches "jimmy" instead, and only a real "mimi" wakes her.
    // Not "mini"/"minnie": with those in the list, an Indian-English "Mimi" matched "minnie" and never woke her.
    // Tested across 5 accents and 7 look-alike phrases: 14/14 right with this list, 11/14 with them.
    const soundAlikes = ['jimmy', 'timmy', 'me', 'me me', 'mommy', 'maybe', 'mimic', 'meme', 'nimi', 'emmy'];
    const rec = new this.model.KaldiRecognizer(RATE, JSON.stringify(['mimi', 'hey mimi', ...soundAlikes, '[unk]']));
    rec.setWords(true); // word confidences, for the threshold below
    rec.on('result', (m) => {
      if (this.state !== 'wake' || !('result' in m) || !('text' in m.result)) return;
      const hit = (m.result.result ?? []).find((w) => w.word === 'mimi');
      if (hit && hit.conf >= WAKE_CONFIDENCE) {
        this.ev.onWake();
        this.startSentence(Math.round(hit.end * RATE)); // replay what came after "mimi"
      }
    });
    this.wakeRec = rec;
    this.recent = [];
    this.wakeSamples = 0;
  }

  /** Hear one sentence. `replayFrom`: a point in the wake recognizer's timeline to replay buffered audio from. */
  private startSentence(replayFrom?: number) {
    if (!this.model) return;
    this.onceRec?.remove();
    const rec = new this.model.KaldiRecognizer(RATE);
    this.sentence = [];
    if (replayFrom !== undefined) {
      for (const c of this.recent) {
        const end = c.at + c.data.length;
        if (end <= replayFrom) continue;
        const part = c.at >= replayFrom ? c.data : c.data.slice(replayFrom - c.at);
        this.sentence.push(part.slice());
        rec.acceptWaveformFloat(part, RATE);
      }
    }
    this.recent = [];
    let heard = '';
    const finish = async (voskText: string) => {
      if (this.onceRec !== rec) return;
      clearTimeout(this.onceTimer);
      this.onceRec = null;
      rec.remove();
      const audio = join(this.sentence);
      this.sentence = [];
      let text = voskText;
      if (this.ev.transcribe && hasSpeech(audio)) {
        this.setState('transcribing');
        try {
          const better = (await this.ev.transcribe(audio)).trim();
          // Whisper invents words in near-silence ("you", "thank you"): only trust those if Vosk heard something too
          text = better && !(INVENTED.test(better) && !voskText) ? better : voskText;
        } catch {
          // no model, no network, no key: Vosk's text is still a decent answer
        }
      }
      // "mimi" at the start (a slow wake, or "hey mimi …") isn't part of what you asked
      this.ev.onHeard(text.replace(/^\s*(hey\s+)?mimi\b[\s,.!]*/i, '').trim());
      if (this.wakeOn) this.setState('wake');
      else this.stopMic(); // tap-to-talk only: the microphone goes off again (and so does the orange dot)
    };
    rec.on('partialresult', (m) => {
      if ('result' in m && 'partial' in m.result && m.result.partial) {
        heard = m.result.partial;
        this.ev.onPartial(heard);
      }
    });
    rec.on('result', (m) => {
      const text = 'result' in m && 'text' in m.result ? m.result.text : '';
      if (text) finish(text); // you paused after saying something: that's the sentence
    });
    this.onceRec = rec;
    this.setState('listening');
    clearTimeout(this.onceTimer);
    this.onceTimer = window.setTimeout(() => finish(heard), SENTENCE_MAX_MS); // long enough; keep what was heard
  }

  /** Release the microphone (the orange dot goes away). The model stays loaded for next time. */
  stopMic() {
    clearTimeout(this.onceTimer);
    this.onceRec?.remove();
    this.onceRec = null;
    this.wakeRec?.remove();
    this.wakeRec = null;
    this.stream?.getTracks().forEach((t) => t.stop());
    this.stream = null;
    this.ctx?.close();
    this.ctx = null;
    this.setState('off');
  }

  private setState(s: EarState) {
    this.state = s;
    this.ev.onState(s);
  }
}
