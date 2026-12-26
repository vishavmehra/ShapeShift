// The head loop with a governor (T-501): the frame rate drops when the loop's own work goes over its budget, and nothing a visitor
// relies on changes with it: a rest on a control still presses it once, a pause and a resume start from the full rate again, and
// with no governor every frame is read as before.
import { describe, expect, it } from 'vitest';
import { createFpsGovernor, type FpsGovernor } from '../../../src/input/head/fps-governor';
import { AT_BTN, NEUTRAL, rig, type Rig } from './loop-rig';

/** A governor with the documented numbers and a clock that reports `work` ms for every frame, on the rig's own timeline. */
function paced(work: number): { governor: FpsGovernor; clock: () => number; bind: (r: Rig) => void } {
  const governor = createFpsGovernor({ fullFps: 30, lowFps: 15, budget: 0.3, windowMs: 1000 });
  let rigRef: Rig | undefined;
  let calls = 0;
  // The loop reads the clock twice per frame: when the work starts and when it ends.
  const clock = (): number => (rigRef?.state.t ?? 0) + (calls++ % 2 === 0 ? 0 : work);
  return { governor, clock, bind: (r) => void (rigRef = r) };
}

async function started(work: number): Promise<{ r: Rig; governor: FpsGovernor }> {
  const p = paced(work);
  const r = rig({ enabled: true, pace: { governor: p.governor, clock: p.clock } });
  p.bind(r);
  expect(await r.h.start()).toEqual({ ok: true });
  return { r, governor: p.governor };
}

describe('the head loop with a governor', () => {
  it('reads every frame the camera sends while the work stays inside the budget', async () => {
    const { r, governor } = await started(3);
    r.frames(NEUTRAL, 31); // calibration
    const before = r.state.draws.length;
    r.frames(NEUTRAL, 60);
    expect(governor.degraded()).toBe(false);
    expect(r.state.draws.length - before).toBe(60);
  });

  it('reads about every second frame once the work has gone over the budget', async () => {
    const { r, governor } = await started(22); // 22 of every 34 ms
    r.frames(NEUTRAL, 31);
    expect(governor.degraded()).toBe(true);
    const before = r.state.draws.length;
    r.frames(NEUTRAL, 60);
    const read = r.state.draws.length - before;
    expect(read).toBeGreaterThanOrEqual(28);
    expect(read).toBeLessThanOrEqual(32);
  });

  it('a rest on a control still presses it once, at the lower rate: dwell is time, not frames', async () => {
    const { r, governor } = await started(22);
    r.frames(NEUTRAL, 31);
    expect(governor.degraded()).toBe(true);
    r.frames(AT_BTN, 20); // 680 ms: not yet
    expect(r.btn.clicks).toBe(0);
    r.frames(AT_BTN, 40);
    expect(r.btn.clicks).toBe(1);
    r.frames(AT_BTN, 200);
    expect(r.btn.clicks).toBe(1);
  });

  it('a pause and a resume start from the full rate again', async () => {
    const { r, governor } = await started(22);
    r.frames(NEUTRAL, 31);
    expect(governor.degraded()).toBe(true);
    r.h.pause();
    expect(await r.h.resume()).toBe(true);
    expect(governor.degraded()).toBe(false);
  });

  it('with no governor every frame is read, as before', async () => {
    const r = rig({ enabled: true });
    expect(await r.h.start()).toEqual({ ok: true });
    r.frames(NEUTRAL, 31);
    const before = r.state.draws.length;
    r.frames(NEUTRAL, 60);
    expect(r.state.draws.length - before).toBe(60);
  });
});
