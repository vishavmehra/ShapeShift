// The random draws the agents share. One base number per archive, made from the seed; every draw is a pure function of
// (base, trial, hit, attempt, channel, frame), so there is no table to keep and every layout of the archive meets the same
// dice (common random numbers): a layout is never ahead only by luck, and a worse limit meets exactly the draws a better
// one did. Nothing reads a clock or a global generator.
import type { Rng } from '../search/rng';

export interface Draws {
  readonly base: number;
  /** The viewport the layouts of this archive are laid out in, px. */
  readonly viewport: { readonly w: number; readonly h: number };
  /** Results of whole-page simulations, by page signature: a page's result does not depend on the other pages of a layout. */
  readonly memo: Map<string, unknown>;
}

export function makeDraws(rng: Rng, viewport: { w: number; h: number }): Draws {
  return { base: Math.floor(rng.next() * 0x100000000) >>> 0, viewport, memo: new Map() };
}

/** Murmur3's 32-bit finaliser: a cheap, well-mixed hash of one integer. */
function mix(h0: number): number {
  let h = h0 >>> 0;
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return (h ^ (h >>> 16)) >>> 0;
}

/** Indices the draw accepts: more than any layout needs. A larger index shares the last one's draw. */
const LIMITS = { hit: 64, attempt: 8, channel: 4, frame: 160 } as const;

/** A standard normal for one place in the run: channels 0 and 1 are the aim offset (x, y), 2 and 3 the per-frame jitter (x, y). */
export function normal(d: Draws, trial: number, hit: number, attempt: number, channel: number, frame = 0): number {
  const at = Math.min(hit, LIMITS.hit - 1);
  const k = Math.min(attempt, LIMITS.attempt - 1);
  const f = Math.min(frame, LIMITS.frame - 1);
  const index = (((trial * LIMITS.hit + at) * LIMITS.attempt + k) * LIMITS.channel + channel) * LIMITS.frame + f;
  const a = mix(d.base ^ Math.imul(index, 0x9e3779b1));
  const b = mix(a + 0x7f4a7c15);
  // Box-Muller; (a + 1) keeps the logarithm finite.
  return Math.sqrt(-2 * Math.log((a + 1) / 4294967297)) * Math.cos((2 * Math.PI * b) / 4294967296);
}
