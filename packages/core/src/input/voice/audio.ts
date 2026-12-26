// Plain sample maths for the on-device recognizer. Pure: no browser, no clock, no storage. Audio goes
// in as numbers and comes out as numbers; nothing here can send or keep it (R6).

/** One buffer from several chunks, in order. */
export function concat(chunks: readonly Float32Array[]): Float32Array {
  let total = 0;
  for (const c of chunks) total += c.length;
  const out = new Float32Array(total);
  let at = 0;
  for (const c of chunks) {
    out.set(c, at);
    at += c.length;
  }
  return out;
}

/**
 * Mono samples from `from` Hz to `to` Hz. Going down, each new sample is the mean of the old ones it
 * covers (a box filter: cheap, and it keeps speech sounds above half the new rate from folding back as
 * noise). Going up, it is linear between neighbours. Equal rates return a copy.
 */
export function resample(samples: Float32Array, from: number, to: number): Float32Array {
  if (!(from > 0) || !(to > 0)) return new Float32Array(0);
  if (from === to) return samples.slice();
  const ratio = from / to;
  const length = Math.floor(samples.length / ratio);
  const out = new Float32Array(length);
  for (let i = 0; i < length; i++) {
    if (ratio > 1) {
      const start = Math.floor(i * ratio);
      const end = Math.min(samples.length, Math.max(start + 1, Math.floor((i + 1) * ratio)));
      let sum = 0;
      for (let j = start; j < end; j++) sum += samples[j] ?? 0;
      out[i] = sum / (end - start);
    } else {
      const at = i * ratio;
      const lo = Math.floor(at);
      const a = samples[lo] ?? 0;
      const b = samples[Math.min(lo + 1, samples.length - 1)] ?? a;
      out[i] = a + (b - a) * (at - lo);
    }
  }
  return out;
}

/** Root mean square: how loud, from 0 (silence) to 1 (full scale). */
export function rms(samples: Float32Array): number {
  if (samples.length === 0) return 0;
  let sum = 0;
  for (const s of samples) sum += s * s;
  return Math.sqrt(sum / samples.length);
}
