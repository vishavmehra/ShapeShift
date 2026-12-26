// The arithmetic of the pointing check (catalog/calibrate-parts.ts): where targets go, what a tap is, and
// that the records it leaves fit with the layout's own Fitts fit (steward/calibration/fit.ts).
import { describe, expect, it } from 'vitest';
import { isHit, planTargets, Trials, type TapRecord } from '../../src/catalog/calibrate-parts';
import { CALIBRATION_MIN_TRIAL_MS, CALIBRATION_TARGETS, CALIBRATION_WARMUP_TARGETS, TARGET_SIZES_PX } from '../../src/config/thresholds';
import { fitTaps } from '../../src/controller/pointing';

const FIELD = { w: 320, h: 160 } as const;

describe('planTargets', () => {
  const plan = planTargets(FIELD.w, FIELD.h);
  const counted = plan.slice(CALIBRATION_WARMUP_TARGETS);

  it('is a warm-up target and then CALIBRATION_TARGETS counted ones, always the same', () => {
    expect(plan).toHaveLength(CALIBRATION_WARMUP_TARGETS + CALIBRATION_TARGETS);
    expect(planTargets(FIELD.w, FIELD.h)).toEqual(plan);
  });

  it('draws widths from the layout sizes, each the same number of times (the miss rate is read at their mean)', () => {
    const times = new Map<number, number>();
    for (const t of counted) times.set(t.width, (times.get(t.width) ?? 0) + 1);
    expect([...times.keys()].sort((a, b) => a - b)).toEqual([...TARGET_SIZES_PX]);
    expect(new Set(times.values()).size).toBe(1);
  });

  it('keeps every target fully inside the field, with the warm-up in the middle', () => {
    for (const t of plan) {
      expect(t.x - t.width / 2).toBeGreaterThanOrEqual(0);
      expect(t.x + t.width / 2).toBeLessThanOrEqual(FIELD.w);
      expect(t.y).toBe(FIELD.h / 2);
    }
    expect(plan[0]?.x).toBe(FIELD.w / 2);
  });

  it('moves a real distance each time, and neither the sizes nor the reaches only grow', () => {
    for (let i = 1; i < plan.length; i += 1) {
      const move = Math.abs((plan[i]?.x ?? 0) - (plan[i - 1]?.x ?? 0));
      expect(move).toBeGreaterThan(0.2 * (FIELD.w - 96));
    }
    const widths = counted.map((t) => t.width);
    expect(widths).not.toEqual([...widths].sort((a, b) => a - b));
  });

  it('fits a narrow phone field too', () => {
    for (const t of planTargets(280, FIELD.h)) expect(t.x + t.width / 2).toBeLessThanOrEqual(280);
  });
});

describe('isHit', () => {
  it('is a circle: its corner is a miss, its edge a hit', () => {
    const t = { x: 100, y: 80, width: 64 };
    expect(isHit(t, { x: 100, y: 80 })).toBe(true);
    expect(isHit(t, { x: 132, y: 80 })).toBe(true);
    expect(isHit(t, { x: 133, y: 80 })).toBe(false);
    expect(isHit(t, { x: 130, y: 110 })).toBe(false);
  });
});

describe('Trials', () => {
  /** Taps every target at its centre after `gap` ms, with a hit on all but `missed` of the counted ones. */
  function run(gap: (r: TapRecord | null) => number, missed = 0): { records: TapRecord[]; trials: Trials } {
    const plan = planTargets(FIELD.w, FIELD.h);
    const trials = new Trials(plan, 0);
    const records: TapRecord[] = [];
    let now = 0;
    let n = 0;
    while (!trials.finished) {
      const target = trials.target;
      if (target === null) break;
      now += gap(records.at(-1) ?? null);
      const off = n >= CALIBRATION_WARMUP_TARGETS && n - CALIBRATION_WARMUP_TARGETS < missed ? target.width : 0;
      const out = trials.tap({ x: target.x + off, y: target.y }, now);
      if (out.kind === 'counted') records.push(out.record);
      n += 1;
    }
    return { records, trials };
  }

  it('ignores a tap sooner than a person can move, and keeps the same target', () => {
    const trials = new Trials(planTargets(FIELD.w, FIELD.h), 1_000);
    const first = trials.target;
    expect(trials.tap({ x: 1, y: 1 }, 1_000 + CALIBRATION_MIN_TRIAL_MS - 1)).toEqual({ kind: 'ignored' });
    expect(trials.target).toBe(first);
  });

  it('does not count the warm-up, then counts CALIBRATION_TARGETS and finishes', () => {
    const { records, trials } = run(() => 400);
    expect(records).toHaveLength(CALIBRATION_TARGETS);
    expect(trials.finished).toBe(true);
    expect(trials.target).toBeNull();
    expect(trials.progress).toEqual({ done: CALIBRATION_TARGETS, of: CALIBRATION_TARGETS });
  });

  it('records the distance from where the last tap landed to the next target, its width, the time and the hit', () => {
    const { records } = run(() => 400, 2);
    expect(records[0]).toMatchObject({ width: expect.any(Number), timeMs: 400, hit: false });
    expect(records.filter((r) => !r.hit)).toHaveLength(2);
    for (const r of records) {
      expect(r.distance).toBeGreaterThan(0);
      expect(TARGET_SIZES_PX).toContain(r.width);
    }
  });

  it('a person whose time follows Fitts law gets a fit; one whose times ignore difficulty does not', () => {
    const plan = planTargets(FIELD.w, FIELD.h);
    const fitted = new Trials(plan, 0);
    let now = 0;
    let from = plan[0] ?? { x: 0, y: 0, width: 0 };
    const records: TapRecord[] = [];
    for (const target of plan) {
      const move = Math.hypot(target.x - from.x, target.y - from.y);
      now += 150 + 190 * Math.log2(move / target.width + 1); // a = 150, b = 190
      const out = fitted.tap({ x: target.x, y: target.y }, now);
      if (out.kind === 'counted') records.push(out.record);
      from = target;
    }
    const ability = fitTaps(records);
    expect(ability).not.toBeNull();
    expect(ability?.b).toBeGreaterThan(150);
    expect(ability?.b).toBeLessThan(230);

    const flat = run(() => 400).records; // every tap 400 ms whatever the difficulty
    expect(fitTaps(flat)).toBeNull();
  });
});
