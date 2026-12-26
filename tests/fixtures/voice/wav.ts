/**
 * Voice clips as bytes (gaps T-556, T-546, T-547; testing.md §12). RIFF/WAVE, 16-bit mono PCM, made by code so the repository holds no
 * audio. These are tones and a speech-like buzz, NOT speech: they drive the microphone path (Chromium's fake capture takes a WAV with
 * `--use-file-for-fake-audio-capture=<file>`) and time it; they cannot test what Moonshine hears. The recorded Set C clips (models.md §9A,
 * four speakers) need real voices and a person's consent: NEEDS-USER (T-451, T-653).
 */

/** The rate the Moonshine encoder expects (`sampleRate` in the model manifest, input/voice/moonshine-manifest.ts). */
export const WAV_RATE_HZ = 16_000;
const WAV_HEADER_BYTES = 44;

/** The whole file: header and samples (each clamped to -1..1). */
export function wavBytes(samples: ArrayLike<number>, rate: number = WAV_RATE_HZ): Uint8Array {
  const data = samples.length * 2;
  const out = new Uint8Array(WAV_HEADER_BYTES + data);
  const view = new DataView(out.buffer);
  const tag = (offset: number, text: string): void => {
    for (let i = 0; i < text.length; i += 1) out[offset + i] = text.charCodeAt(i);
  };
  tag(0, 'RIFF');
  view.setUint32(4, WAV_HEADER_BYTES - 8 + data, true);
  tag(8, 'WAVE');
  tag(12, 'fmt ');
  view.setUint32(16, 16, true); // the fmt chunk is 16 bytes for PCM
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, rate, true);
  view.setUint32(28, rate * 2, true); // bytes per second
  view.setUint16(32, 2, true); // bytes per sample frame
  view.setUint16(34, 16, true); // bits per sample
  tag(36, 'data');
  view.setUint32(40, data, true);
  for (let i = 0; i < samples.length; i += 1) {
    const x = Math.max(-1, Math.min(1, samples[i] ?? 0));
    view.setInt16(WAV_HEADER_BYTES + 2 * i, Math.round(x * 32767), true);
  }
  return out;
}

const count = (ms: number, rate: number): number => Math.round((ms / 1000) * rate);

export const silence = (ms: number, rate: number = WAV_RATE_HZ): Float32Array => new Float32Array(count(ms, rate));

/** A pure tone at half scale. */
export const tone = (ms: number, hz: number, rate: number = WAV_RATE_HZ): Float32Array =>
  Float32Array.from({ length: count(ms, rate) }, (_, i) => 0.5 * Math.sin((2 * Math.PI * hz * i) / rate));

/**
 * A speech-like buzz: a 120 Hz voice with three harmonics, opened and closed three times a second like syllables, with a little repeatable
 * noise. Its level is well above VOICE_SILENCE_RMS, so the voice path takes it for an utterance and runs the model on it; the model will not
 * find words in it.
 */
export function buzz(ms: number, seed = 1, rate: number = WAV_RATE_HZ): Float32Array {
  let s = seed >>> 0;
  const noise = (): number => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return (s / 0x1_0000_0000) * 2 - 1;
  };
  return Float32Array.from({ length: count(ms, rate) }, (_, i) => {
    const t = i / rate;
    const voice = [1, 2, 3, 4].reduce((sum, h) => sum + Math.sin(2 * Math.PI * 120 * h * t) / h, 0) / 2.1;
    const syllable = Math.abs(Math.sin(Math.PI * 3 * t));
    return 0.6 * syllable * voice + 0.02 * noise();
  });
}

/** Clips in a row. */
export const joined = (...parts: Float32Array[]): Float32Array => {
  const out = new Float32Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
};
