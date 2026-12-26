// The frame pipeline: calibrate, then pose -> pointer -> filter -> magnet -> dwell, driven by numbers only.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { HEAD_GAIN, HEAD_POSE_HALF_RANGE } from '../../../src/input/head/config';
import { createPipeline, type Frame, type FrameOut, type Pipeline } from '../../../src/input/head/pipeline';
import type { Pose } from '../../../src/input/head/pose';
import type { HeadTarget } from '../../../src/input/head/types';
import { poseAt, tgt, VP } from './fixtures';

const K = HEAD_GAIN / HEAD_POSE_HALF_RANGE;
const FRAME_MS = 33;
const STILL: Pose[] = Array.from({ length: 30 }, () => ({ x: 0, y: 0 }));
const BTN = tgt('btn', 400, 300, 200, 80); // centre (500, 340)
const AT_BTN = poseAt({ x: 500, y: 340 }, K);
const AWAY = poseAt({ x: 100, y: 700 }, K);

function ready(): Pipeline {
  const p = createPipeline();
  expect(p.calibrate(STILL).ok).toBe(true);
  return p;
}

/** Feeds `n` frames, 33 ms apart from `t0`, and returns what each said. */
function run(p: Pipeline, pose: Pose | null, t0: number, n: number, targets: readonly HeadTarget[] = [BTN]): FrameOut[] {
  return Array.from({ length: n }, (_, i) => p.frame({ t: t0 + i * FRAME_MS, pose, viewport: VP, targets }));
}
const firedIds = (outs: readonly FrameOut[]): string[] => outs.flatMap((o) => (o.fired === null ? [] : [o.fired]));

describe('pipeline', () => {
  it('does nothing before it is calibrated: the pointer stays in the middle and nothing fires', () => {
    const p = createPipeline();
    const outs = run(p, AT_BTN, 0, 60);
    expect(firedIds(outs)).toEqual([]);
    expect(outs.every((o) => o.target === null)).toBe(true);
    expect(p.calibration()).toBeNull();
  });

  it('a head that moved during calibration is refused and the pipeline stays uncalibrated', () => {
    const p = createPipeline();
    const r = p.calibrate([...STILL.slice(1), { x: 0.4, y: 0 }]);
    expect(r).toEqual({ ok: false, reason: 'moving' });
    expect(p.calibration()).toBeNull();
  });

  it('pointing at a button and holding still captures it, then selects it once after DWELL_MS', () => {
    const p = ready();
    const outs = run(p, AT_BTN, 0, 80); // 2.6 s
    expect(outs[5]?.target).toBe('btn');
    expect(outs[5]?.pointer).toEqual({ x: 500, y: 340 }); // snapped to the centre
    expect(firedIds(outs)).toEqual(['btn']);
    const at = outs.findIndex((o) => o.fired !== null);
    expect(at * FRAME_MS).toBeGreaterThanOrEqual(800);
    expect(at * FRAME_MS).toBeLessThan(800 + 3 * FRAME_MS);
    expect(outs[at]?.progress).toBe(1);
  });

  it('turning away before the time is up cancels it', () => {
    const p = ready();
    const first = run(p, AT_BTN, 0, 20); // 660 ms
    const second = run(p, AWAY, 20 * FRAME_MS, 80);
    expect(firedIds([...first, ...second])).toEqual([]);
    expect(second.at(-1)?.target).toBeNull();
  });

  it('pointing back after a selection selects again, but only after leaving and the cooldown', () => {
    const p = ready();
    const a = run(p, AT_BTN, 0, 40);
    const b = run(p, AWAY, 40 * FRAME_MS, 30);
    const c = run(p, AT_BTN, 70 * FRAME_MS, 80);
    expect(firedIds(a)).toEqual(['btn']);
    expect(firedIds(b)).toEqual([]);
    expect(firedIds(c)).toEqual(['btn']);
  });

  it('a frame with no face freezes the pointer and cancels the dwell; a long loss says so', () => {
    const p = ready();
    const on = run(p, AT_BTN, 0, 20);
    const lastPointer = on.at(-1)?.pointer;
    const gone = run(p, null, 20 * FRAME_MS, 30); // 990 ms without a face
    expect(gone[0]).toMatchObject({ face: false, lost: false, target: null, progress: 0, pointer: lastPointer });
    expect(gone.at(-1)).toMatchObject({ face: false, lost: true, pointer: lastPointer });
    const back = run(p, AT_BTN, 50 * FRAME_MS, 10);
    expect(back[0]).toMatchObject({ face: true, lost: false });
    expect(firedIds([...on, ...gone, ...back])).toEqual([]); // the dwell had to start over
  });

  it('never selects a disabled or hidden target', () => {
    for (const flags of [{ enabled: false }, { visible: false }]) {
      const p = ready();
      const outs = run(p, AT_BTN, 0, 80, [tgt('btn', 400, 300, 200, 80, flags)]);
      expect(firedIds(outs)).toEqual([]);
      expect(outs.every((o) => o.target === null)).toBe(true);
    }
  });

  it('recalibrate forgets the centre; reset keeps it', () => {
    const p = ready();
    p.reset();
    expect(p.calibration()).not.toBeNull();
    p.recalibrate();
    expect(p.calibration()).toBeNull();
  });
});

describe('pipeline: properties', () => {
  const targets = [tgt('a', 50, 50), tgt('b', 300, 100, 200, 60), tgt('c', 700, 500, 120, 90, { enabled: false }), tgt('d', 100, 600, 150, 80, { visible: false })];
  const frames = fc.array(
    fc.record({ dt: fc.integer({ min: 5, max: 120 }), face: fc.boolean(), x: fc.integer({ min: 0, max: 999 }), y: fc.integer({ min: 0, max: 799 }) }),
    { minLength: 1, maxLength: 200 },
  );

  it('a selection is always of an enabled, visible target, on a frame that saw a face, with the pointer on it', () => {
    fc.assert(
      fc.property(frames, (list) => {
        const p = ready();
        let t = 0;
        for (const f of list) {
          t += f.dt;
          const frame: Frame = { t, pose: f.face ? poseAt({ x: f.x, y: f.y }, K) : null, viewport: VP, targets };
          const out = p.frame(frame);
          if (out.fired === null) continue;
          const hit = targets.find((x) => x.id === out.fired);
          if (hit === undefined || !hit.enabled || !hit.visible || !out.face || out.target !== out.fired) return false;
        }
        return true;
      }),
      { numRuns: 300 },
    );
  });

  it('the pointer is always inside the viewport', () => {
    fc.assert(
      fc.property(frames, (list) => {
        const p = ready();
        let t = 0;
        return list.every((f) => {
          t += f.dt;
          const o = p.frame({ t, pose: f.face ? poseAt({ x: f.x * 3 - 1000, y: f.y * 3 - 800 }, K) : null, viewport: VP, targets });
          return o.pointer.x >= 0 && o.pointer.x <= VP.w - 1 && o.pointer.y >= 0 && o.pointer.y <= VP.h - 1;
        });
      }),
      { numRuns: 200 },
    );
  });
});
