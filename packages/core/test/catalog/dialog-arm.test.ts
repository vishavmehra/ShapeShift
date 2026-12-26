// The commit dialog's arming window (NEW-16), on a fake clock: nothing answers before the window has passed, and a dialog that
// never started never answers. The same rule in a real browser is in ss-dialog-presenter.pw.ts and tests/fault/fx04.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { createArm } from '../../src/catalog/dialog-arm';
import { DIALOG_ARM_MS, T, validateThresholds } from '../../src/config/thresholds';

const clock = (): { now: () => number; at: (ms: number) => void } => {
  let t = 1_000;
  return { now: () => t, at: (ms) => void (t = 1_000 + ms) };
};

describe('arming window of the commit dialog', () => {
  it('is 500 ms, inside its range', () => {
    expect(DIALOG_ARM_MS).toBe(500);
    expect(T.DIALOG_ARM_MS).toBe(DIALOG_ARM_MS);
    expect(validateThresholds({ ...T, DIALOG_ARM_MS: 299 })).toContain('DIALOG_ARM_MS out of range');
    expect(validateThresholds({ ...T, DIALOG_ARM_MS: 1_001 })).toContain('DIALOG_ARM_MS out of range');
    expect(validateThresholds()).not.toContain('DIALOG_ARM_MS out of range');
  });

  it('a dialog that never opened never answers', () => {
    const c = clock();
    const arm = createArm(c.now, DIALOG_ARM_MS);
    c.at(10_000);
    expect(arm.ready).toBe(false);
  });

  it('ignores presses in the window and answers from the edge on (a tap at 200 ms is lost, a tap at 600 ms works)', () => {
    const c = clock();
    const arm = createArm(c.now, DIALOG_ARM_MS);
    arm.start();
    for (const ms of [0, 1, 200, 499]) {
      c.at(ms);
      expect(arm.ready, `at ${ms} ms`).toBe(false);
    }
    for (const ms of [500, 600, 60_000]) {
      c.at(ms);
      expect(arm.ready, `at ${ms} ms`).toBe(true);
    }
  });

  it('property: ready exactly when the window has passed, for any window and any time since the start', () => {
    fc.assert(
      fc.property(fc.integer({ min: 300, max: 1_000 }), fc.integer({ min: 0, max: 5_000 }), (windowMs, since) => {
        const c = clock();
        const arm = createArm(c.now, windowMs);
        arm.start();
        c.at(since);
        return arm.ready === since >= windowMs;
      }),
    );
  });

  it('a window that never ends (a broken clock) never arms: NaN fails closed', () => {
    const arm = createArm(() => Number.NaN, DIALOG_ARM_MS);
    arm.start();
    expect(arm.ready).toBe(false);
  });
});
