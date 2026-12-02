import { pipeline, type AutomaticSpeechRecognitionPipeline } from '@huggingface/transformers';

// Whisper (OpenAI's open speech model) for the sentence she hears, run locally on the GPU with transformers.js.
// Vosk stays her cheap always-on wake word; once she's awake, Whisper transcribes what you said, because the
// small Vosk model got 15.8% of words wrong across five accents ("open spotify" → "hogan spotify").
// The model (whisper-base.en, ~75 MB) downloads once from Hugging Face and is cached by the browser engine.

const MODEL = 'onnx-community/whisper-base.en';
let asr: Promise<AutomaticSpeechRecognitionPipeline> | null = null;

/** Load once (download on first use). `onProgress` gets 0..100 while downloading. */
export function loadWhisper(onProgress?: (pct: number) => void) {
  asr ??= (async () => {
    const gpu = 'gpu' in navigator;
    return (await pipeline('automatic-speech-recognition', MODEL, {
      device: gpu ? 'webgpu' : 'wasm',
      dtype: gpu ? { encoder_model: 'fp32', decoder_model_merged: 'q4' } : 'q8',
      progress_callback: (p) => { if (p.status === 'progress_total') onProgress?.(Math.round(p.progress)); },
    })) as AutomaticSpeechRecognitionPipeline;
  })();
  asr.catch(() => { asr = null; }); // a failed load can be retried later
  return asr;
}

/** 16 kHz mono audio → text. */
export async function transcribe(audio: Float32Array, onProgress?: (pct: number) => void): Promise<string> {
  const run = await loadWhisper(onProgress);
  const out = await run(audio);
  const text = Array.isArray(out) ? out.map((o) => o.text).join(' ') : out.text;
  return text.replace(/\[[^\]]*\]|\([^)]*\)/g, '').trim(); // drop "[BLANK_AUDIO]", "(music)" and the like
}
