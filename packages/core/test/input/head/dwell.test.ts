// Dwell selection. PR-H3: one dwell never fires twice. The script property checks every fire against
// what the frames really did; the negative runs the same checks on a dwell that forgets to wait for a leave.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { DEFAULT_DWELL, DWELL_START, dwellStep, ringFraction, type DwellOut, type DwellParams, type DwellState } from '../../../src/input/head/dwell';

const P: DwellParams = DEFAULT_DWELL; // 800 ms, cooldown 600 ms

type Step = (s: DwellState, i: { t: number; target: string | null }, p: DwellParams) => DwellOut;

/** Frames at `ms` apart on one target, from `from`; returns the fires and the last state. */
function rest(step: Step, s: DwellState, target: string | null, from: number, to: number, ms = 33): { s: DwellState; fires: Array<{ t: number; id: string }> } {
  const fires: Array<{ t: number; id: string }> = [];
  for (let t = from; t <= to; t += ms) {
    const o = step(s, { t, target }, P);
    s = o.state;
    if (o.fired !== null) fires.push({ t, id: o.fired });
  }
  return { s, fires };
}

describe('dwell: unit', () => {
  it('uses the documented times (config §2)', () => {
    expect(P).toEqual({ dwellMs: 800, cooldownMs: 600 });
  });

  it('fires once after DWELL_MS on one target, with progress rising from 0 to 1', () => {
    let s: DwellState = DWELL_START;
    const a = dwellStep(s, { t: 1000, target: 'a' }, P);
    expect(a.progress).toBe(0);
    s = a.state;
    const half = dwellStep(s, { t: 1400, target: 'a' }, P);
    expect(half.progress).toBeCloseTo(0.5);
    expect(half.fired).toBeNull();
    const before = dwellStep(half.state, { t: 1799, target: 'a' }, P);
    expect(before.fired).toBeNull();
    const at = dwellStep(before.state, { t: 1800, target: 'a' }, P);
    expect(at).toMatchObject({ fired: 'a', progress: 1 });
  });

  it('resting on the target after it fired does not fire again, however long', () => {
    const first = rest(dwellStep, DWELL_START, 'a', 0, 900); // frames 33 ms apart: the fire is at 825
    expect(first.fires).toHaveLength(1);
    expect(rest(dwellStep, first.s, 'a', 858, 60_000).fires).toEqual([]);
  });

  it('leaving cancels: no fire, no progress, and coming back starts from zero', () => {
    let s = rest(dwellStep, DWELL_START, 'a', 0, 700).s;
    const gone = dwellStep(s, { t: 733, target: null }, P);
    expect(gone).toMatchObject({ fired: null, progress: 0 });
    s = gone.state;
    const back = dwellStep(s, { t: 766, target: 'a' }, P);
    expect(back.progress).toBe(0);
    expect(rest(dwellStep, back.state, 'a', 800, 1500).fires).toEqual([]); // 734 ms since the restart
    expect(rest(dwellStep, back.state, 'a', 1500, 1700).fires).toHaveLength(1);
  });

  it('moving to another target restarts the dwell on it', () => {
    const s = rest(dwellStep, DWELL_START, 'a', 0, 700).s;
    const b = dwellStep(s, { t: 733, target: 'b' }, P);
    expect(b.progress).toBe(0);
    expect(rest(dwellStep, b.state, 'b', 766, 1500).fires).toEqual([]);
    expect(rest(dwellStep, b.state, 'b', 1500, 1600).fires).toHaveLength(1);
  });

  it('after a fire, the same target needs a leave and the cooldown before it can fire again', () => {
    const f = rest(dwellStep, DWELL_START, 'a', 0, 900);
    const firedAt = f.fires[0]?.t ?? 0;
    let s = dwellStep(f.s, { t: firedAt + 33, target: null }, P).state; // left
    const early = rest(dwellStep, s, 'a', firedAt + 66, firedAt + 600 - 33); // back inside the cooldown
    expect(early.fires).toEqual([]);
    s = early.s;
    // the dwell on 'a' starts once the cooldown has passed, then takes DWELL_MS
    const later = rest(dwellStep, s, 'a', firedAt + 600, firedAt + 600 + 900);
    expect(later.fires).toHaveLength(1);
    expect((later.fires[0]?.t ?? 0) - firedAt).toBeGreaterThanOrEqual(600 + 800);
  });

  it('a frame with a bad time changes nothing; a clock that goes back starts the dwell again', () => {
    const s = rest(dwellStep, DWELL_START, 'a', 1000, 1400).s; // the dwell began at 1000
    expect(dwellStep(s, { t: Number.NaN, target: 'a' }, P).state).toBe(s);
    const back = dwellStep(s, { t: 900, target: 'a' }, P);
    expect(back).toMatchObject({ fired: null, progress: 0 });
  });
});

describe('dwell: ring display', () => {
  it('sweeps exactly with the progress normally', () => {
    expect([0, 0.3, 1].map((p) => ringFraction(p, false))).toEqual([0, 0.3, 1]);
  });

  it('under reduced motion it moves in fixed steps and shows something as soon as a dwell starts', () => {
    expect(ringFraction(0, true)).toBe(0);
    expect(ringFraction(0.01, true)).toBe(0.25);
    expect(ringFraction(0.26, true)).toBe(0.5);
    expect(ringFraction(1, true)).toBe(1);
  });

  it('is always between 0 and 1, and never goes down as progress goes up', () => {
    fc.assert(
      fc.property(fc.double({ min: -5, max: 5, noNaN: true }), fc.double({ min: -5, max: 5, noNaN: true }), fc.boolean(), (a, b, reduced) => {
        const fa = ringFraction(a, reduced);
        const fb = ringFraction(b, reduced);
        return fa >= 0 && fa <= 1 && (a > b ? fa >= fb : fa <= fb || a === b);
      }),
    );
    expect(ringFraction(Number.NaN, false)).toBe(0);
  });
});

const target = fc.constantFrom<string | null>(null, 'a', 'b', 'c');
// Random frames, and runs of one target at a steady frame time, so that rests long enough to fire are common.
const scattered = fc.array(fc.record({ dt: fc.integer({ min: 1, max: 400 }), target }), { minLength: 1, maxLength: 120 });
const runs = fc
  .array(fc.record({ target, frames: fc.integer({ min: 1, max: 80 }), dt: fc.integer({ min: 10, max: 60 }) }), { minLength: 1, maxLength: 10 })
  .map((rs) => rs.flatMap((r) => Array.from({ length: r.frames }, () => ({ dt: r.dt, target: r.target }))));
const script = fc.oneof(scattered, runs);

/** Runs a script and returns the first broken rule, or null. */
function broken(step: Step, steps: ReadonlyArray<{ dt: number; target: string | null }>): string | null {
  let s: DwellState = DWELL_START;
  let t = 0;
  let runStart = 0; // start of the current run of the same target
  let prevTarget: string | null | undefined;
  let lastFire: { id: string; t: number; left: boolean } | undefined;
  for (const x of steps) {
    t += x.dt;
    if (x.target !== prevTarget) runStart = t;
    prevTarget = x.target;
    if (lastFire !== undefined && x.target !== lastFire.id) lastFire = { ...lastFire, left: true };
    const o = step(s, { t, target: x.target }, P);
    s = o.state;
    if (!(o.progress >= 0 && o.progress <= 1)) return 'progress out of range';
    if (o.fired === null) continue;
    if (o.fired !== x.target) return 'fired a target the pointer was not on';
    if (t - runStart < P.dwellMs) return 'fired before the pointer had rested for DWELL_MS';
    if (lastFire !== undefined && !lastFire.left && lastFire.id === o.fired) return 'fired twice with no leave in between';
    if (lastFire !== undefined && t - lastFire.t < P.cooldownMs) return 'fired again inside the cooldown';
    lastFire = { id: o.fired, t, left: false };
  }
  return null;
}

/** A dwell with no memory of having fired: it fires on every frame once the time is up. */
const forgetful: Step = (s, i, p) => {
  if (i.target === null) return { state: DWELL_START, progress: 0, fired: null };
  if (s.phase === 'dwelling' && s.target === i.target) {
    return i.t - s.startedAt >= p.dwellMs ? { state: s, progress: 1, fired: i.target } : { state: s, progress: (i.t - s.startedAt) / p.dwellMs, fired: null };
  }
  return { state: { phase: 'dwelling', target: i.target, startedAt: i.t }, progress: 0, fired: null };
};

describe('dwell: properties', () => {
  it('PR-H3 positive: no script makes it fire early, twice for one dwell, or inside the cooldown', () => {
    fc.assert(fc.property(script, (steps) => broken(dwellStep, steps) === null), { numRuns: 600 });
    // and the property is not idle: scripts of runs do fire
    const fired = fc.sample(runs, 100).filter((steps) => { let s: DwellState = DWELL_START; let t = 0; return steps.some((x) => { t += x.dt; const o = dwellStep(s, { t, target: x.target }, P); s = o.state; return o.fired !== null; }); });
    expect(fired.length).toBeGreaterThan(20);
  });

  it('PR-H3 negative: the same check catches a dwell that fires on every frame once the time is up', () => {
    const restOnA = Array.from({ length: 80 }, () => ({ dt: 33, target: 'a' }));
    expect(broken(forgetful, restOnA)).toBe('fired twice with no leave in between');
    expect(broken(dwellStep, restOnA)).toBeNull();
    expect(() => fc.assert(fc.property(script, (steps) => broken(forgetful, steps) === null), { numRuns: 600 })).toThrow();
  });

  it('a long rest on one target fires exactly once', () => {
    fc.assert(
      fc.property(fc.integer({ min: 1, max: 150 }), fc.integer({ min: 30, max: 120 }), (ms, n) => {
        const fires = rest(dwellStep, DWELL_START, 'a', 0, ms * n, ms).fires;
        return fires.length === (ms * n >= P.dwellMs ? 1 : 0);
      }),
    );
  });
});
