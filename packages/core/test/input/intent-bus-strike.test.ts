// The anti-double-strike window (T-186; accessibility.md 8E, D-115 "Revisit when"): a Tap that comes sooner than the visitor's
// setting after the last delivered one is dropped, never queued. Off unless the shell hands the bus both the setting and a clock.
// Positive: over random times and settings the bus delivers exactly what a one-line model says it should. Negative: a bus that
// ignores the setting fails that same model, so the property is not vacuous.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { createIntentBus, type IntentBus, type IntentBusDeps } from '../../src/input/intent-bus';
import { flush, submittingTargets, tapOf } from './bus-fixtures';

function rig(o: { gap?: () => number; at?: { t: number }; leaky?: boolean; noClock?: boolean } = {}) {
  const clock = o.at ?? { t: 0 };
  const delivered: number[] = [];
  const sink: IntentBusDeps['sink'] = () => (delivered.push(clock.t), Promise.resolve(true));
  const bus: IntentBus = createIntentBus({
    sink,
    targets: submittingTargets(() => bus),
    ...(o.leaky === true || o.gap === undefined ? {} : { strikeGapMs: o.gap }),
    ...(o.leaky === true || o.noClock === true ? {} : { now: () => clock.t }),
  });
  return { bus, clock, delivered };
}

async function tapAt(r: ReturnType<typeof rig>, t: number, name = 'continue') {
  r.clock.t = t;
  const result = r.bus.submit(tapOf(name));
  await flush();
  return result;
}

describe('a Tap inside the window', () => {
  it('is dropped with the reason "repeat" and never reaches the sink; at the end of the window it goes through', async () => {
    const r = rig({ gap: () => 300 });
    expect((await tapAt(r, 1000)).ok).toBe(true);
    expect(await tapAt(r, 1299)).toEqual({ ok: false, reason: 'repeat' });
    expect((await tapAt(r, 1300)).ok).toBe(true);
    expect(r.delivered).toEqual([1000, 1300]);
  });

  it('is measured from the last DELIVERED Tap: a dropped one does not push the window on', async () => {
    const r = rig({ gap: () => 300 });
    await tapAt(r, 0);
    await tapAt(r, 200); // dropped
    await tapAt(r, 299); // dropped
    expect((await tapAt(r, 300)).ok).toBe(true); // 300 after the first, though only 1 after the last dropped one
  });

  it('applies to any Tap, not only the same one: a double strike lands on the NEXT screen, which is current', async () => {
    const r = rig({ gap: () => 500 });
    await tapAt(r, 0, 'continue');
    expect(await tapAt(r, 120, 'continue')).toMatchObject({ ok: false, reason: 'repeat' });
    expect(await tapAt(r, 140, 'choose')).toMatchObject({ ok: false, reason: 'repeat' });
  });

  it('is read on every Tap, so a change of the setting applies at once', async () => {
    let gap = 0;
    const r = rig({ gap: () => gap });
    await tapAt(r, 0);
    expect((await tapAt(r, 10)).ok).toBe(true); // off
    gap = 400;
    expect((await tapAt(r, 20)).ok).toBe(false); // on, and 10 ms after the last
    gap = 0;
    expect((await tapAt(r, 30)).ok).toBe(true);
  });

  it('reaches voice, head and keys the same way: emit reports the refusal and nothing is pressed', async () => {
    const r = rig({ gap: () => 500 });
    expect(r.bus.emit({ kind: 'activate' }, 'voice')).toEqual({ ok: true, tap: true });
    await flush();
    r.clock.t = 100;
    expect(r.bus.emit({ kind: 'activate' }, 'head')).toEqual({ ok: false, reason: 'repeat' });
    expect(r.delivered).toHaveLength(1);
  });
});

/** Ways the setting can say "no window". A getter that throws is one of them: an unreadable setting is no setting. */
const OFF: ReadonlyArray<readonly [string, (() => number) | undefined]> = [
  ['no setting', undefined],
  ['zero', () => 0],
  ['negative', () => -300],
  ['not a number', () => Number.NaN],
  ['infinite', () => Number.POSITIVE_INFINITY],
  ['a setting that throws', () => { throw new Error('unreadable'); }],
];

describe('the window is off', () => {
  it.each(OFF)('with %s: every Tap goes through', async (_name, gap) => {
    const r = rig(gap === undefined ? {} : { gap });
    for (const t of [0, 1, 2, 3]) expect((await tapAt(r, t)).ok).toBe(true);
    expect(r.delivered).toEqual([0, 1, 2, 3]);
  });

  it('with no clock the bus cannot tell "soon" and lets every Tap through', async () => {
    const r = rig({ gap: () => 1000, noClock: true });
    for (const t of [0, 1, 2]) expect((await tapAt(r, t)).ok).toBe(true);
  });

  it('with a clock that went backwards the Tap is not "soon"', async () => {
    const r = rig({ gap: () => 500 });
    await tapAt(r, 5000);
    expect((await tapAt(r, 100)).ok).toBe(true);
  });

  it('with a clock that gives nonsense the Tap is not refused', async () => {
    const r = rig({ gap: () => 500 });
    await tapAt(r, 0);
    expect((await tapAt(r, Number.NaN)).ok).toBe(true);
  });
});

describe('the older refusals come first', () => {
  it('a stale Tap says "stale" and an unanswered one says "busy", even inside the window', async () => {
    const at = { t: 0 };
    let pendingResolve: (() => void) | undefined;
    const bus = createIntentBus({
      sink: () => new Promise<boolean>((resolve) => (pendingResolve = () => resolve(true))),
      strikeGapMs: () => 500,
      now: () => at.t,
    });
    expect(bus.submit(tapOf('continue')).ok).toBe(true);
    at.t = 10;
    expect(bus.submit(tapOf('continue'))).toEqual({ ok: false, reason: 'busy' }); // answer still awaited
    pendingResolve?.();
    await flush();
    expect(bus.submit(tapOf('continue'), () => false)).toEqual({ ok: false, reason: 'stale' });
    expect(bus.submit(tapOf('continue'))).toEqual({ ok: false, reason: 'repeat' });
  });
});

describe('properties over random times and settings', () => {
  /** The whole rule in a few lines: delivered iff there is no earlier delivered Tap, or the gap is 0, or it is not inside the window. */
  function model(gap: number, times: readonly number[]): number[] {
    const out: number[] = [];
    for (const t of times) {
      const last = out.at(-1);
      const soon = last !== undefined && gap > 0 && t - last >= 0 && t - last < gap;
      if (!soon) out.push(t);
    }
    return out;
  }
  const times = fc.array(fc.integer({ min: 0, max: 5000 }), { maxLength: 30 });
  const gaps = fc.oneof(fc.constant(0), fc.integer({ min: 1, max: 1500 }));

  async function run(gap: number, ts: readonly number[], leaky: boolean): Promise<number[]> {
    const r = rig({ gap: () => gap, leaky });
    for (const t of ts) await tapAt(r, t);
    return r.delivered;
  }

  it('the bus delivers exactly the Taps the rule allows', async () => {
    await fc.assert(
      fc.asyncProperty(gaps, times, async (gap, ts) => {
        expect(await run(gap, ts, false)).toEqual(model(gap, ts)); // a block body: fast-check reads a returned value as the verdict
      }),
    );
  });

  it('no two delivered Taps are closer than the setting, whatever the order of times that is non-decreasing', async () => {
    await fc.assert(
      fc.asyncProperty(fc.integer({ min: 1, max: 1500 }), times, async (gap, ts) => {
        const sorted = [...ts].sort((a, b) => a - b);
        const got = await run(gap, sorted, false);
        for (let i = 1; i < got.length; i += 1) expect((got[i] ?? 0) - (got[i - 1] ?? 0)).toBeGreaterThanOrEqual(gap);
      }),
    );
  });

  it('negative control: a bus that ignores the setting breaks the same rule', async () => {
    const leaky = fc.assert(
      fc.asyncProperty(fc.integer({ min: 1, max: 1500 }), times, async (gap, ts) => {
        expect(await run(gap, ts, true)).toEqual(model(gap, ts));
      }),
    );
    await expect(leaky).rejects.toThrow(/Counterexample/);
  });
});
