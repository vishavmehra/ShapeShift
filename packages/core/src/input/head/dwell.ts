// Dwell selection (config §2, accessibility §8E): rest on one target for DWELL_MS and it fires, once.
// A reducer: (state, {time, target}) -> (state, progress, fired). Pure, no timers, so a frame clock
// drives it and a test can drive it with none.
//   - Leaving the target (to nothing, or to another one) cancels the dwell; another target starts afresh.
//   - After a fire the state is "must leave": the same target cannot fire again until the pointer has
//     left it, and nothing starts before DWELL_COOLDOWN_MS has passed (PR-H3: never twice for one dwell).
//   - A frame with no target (a lost face, a pause) is a leave. A frame with a bad time changes nothing.
// `ringFraction` is the progress display: a sweep normally, and fixed steps under prefers-reduced-motion
// (accessibility §8E "reduced-motion -> static fill").
import { DWELL_COOLDOWN_MS, DWELL_MS, HEAD_RING_STEPS_REDUCED } from './config';

export interface DwellParams {
  readonly dwellMs: number;
  readonly cooldownMs: number;
}

export const DEFAULT_DWELL: DwellParams = { dwellMs: DWELL_MS, cooldownMs: DWELL_COOLDOWN_MS };

export interface IdleState {
  readonly phase: 'idle';
  /** No dwell may start before this time (the cooldown after a fire). */
  readonly blockedUntil: number;
  /** The target that just fired; it cannot fire again until the pointer has left it. */
  readonly mustLeave: string | null;
}

export type DwellState = IdleState | { readonly phase: 'dwelling'; readonly target: string; readonly startedAt: number };

export const DWELL_START: IdleState = { phase: 'idle', blockedUntil: Number.NEGATIVE_INFINITY, mustLeave: null };

export interface DwellOut {
  readonly state: DwellState;
  /** 0 to 1 while a dwell runs; 0 otherwise. */
  readonly progress: number;
  /** The target that was just selected, on the one frame it happens. */
  readonly fired: string | null;
}

export function dwellStep(
  s: DwellState,
  input: { readonly t: number; readonly target: string | null },
  p: DwellParams = DEFAULT_DWELL,
): DwellOut {
  const { t, target } = input;
  if (!Number.isFinite(t)) return { state: s, progress: 0, fired: null };
  if (s.phase === 'dwelling' && target === s.target) {
    const elapsed = t - s.startedAt;
    if (elapsed < 0) return { state: { ...s, startedAt: t }, progress: 0, fired: null }; // the clock went back: start again
    if (elapsed >= p.dwellMs) {
      const after: IdleState = { phase: 'idle', blockedUntil: t + p.cooldownMs, mustLeave: target };
      return { state: after, progress: 1, fired: target };
    }
    return { state: s, progress: elapsed / p.dwellMs, fired: null };
  }
  // Idle, or a dwell whose target changed or went away (that dwell is cancelled).
  const idle = s.phase === 'idle' ? s : DWELL_START;
  if (target === null) return { state: { ...idle, mustLeave: null }, progress: 0, fired: null };
  if (target === idle.mustLeave) return { state: idle, progress: 0, fired: null }; // still resting on what fired
  if (t < idle.blockedUntil) return { state: { ...idle, mustLeave: null }, progress: 0, fired: null };
  return { state: { phase: 'dwelling', target, startedAt: t }, progress: 0, fired: null };
}

/** How much of the ring to fill, 0 to 1: the exact progress, or in `steps` fixed steps under reduced motion (no sweep). */
export function ringFraction(progress: number, reducedMotion: boolean, steps: number = HEAD_RING_STEPS_REDUCED): number {
  const p = Number.isFinite(progress) ? Math.min(1, Math.max(0, progress)) : 0;
  return reducedMotion && p > 0 ? Math.ceil(p * steps) / steps : p;
}
