// F-03: a refused screen is tried again as the lean page; only when that is refused too does the caller fail open. Fail closed: a plan
// is on screen only when its own show resolved.
import { describe, expect, it, vi } from 'vitest';
import { showOrFallBack, wasRefused } from '../../src/shell/audit-ladder';
import type { ScreenPlan } from '../../src/types';

const plan = (id: string): ScreenPlan => ({ id }) as unknown as ScreenPlan;
const refusal = (): Error => Object.assign(new Error('screen refused'), { errors: [{ code: 'INVARIANT', detail: 'I5', at: 'x' }] });
const CHOSEN = plan('chosen');
const LEAN = plan('lean');
const offer = (): Promise<{ plan: ScreenPlan; io: string }> => Promise.resolve({ plan: LEAN, io: 'lean-io' });

describe('showOrFallBack', () => {
  it('a plan that shows is the only one asked, and the lean page is never built', async () => {
    const show = vi.fn(async () => undefined);
    const lean = vi.fn(offer);
    await showOrFallBack(CHOSEN, 'io', lean, show);
    expect(show.mock.calls).toEqual([[CHOSEN, 'io']]);
    expect(lean).not.toHaveBeenCalled();
  });

  it('a refused plan is replaced by the lean page, shown with the lean io', async () => {
    const show = vi.fn(async (p: ScreenPlan) => {
      if (p === CHOSEN) throw refusal();
    });
    await showOrFallBack(CHOSEN, 'io', offer, show);
    expect(show.mock.calls).toEqual([[CHOSEN, 'io'], [LEAN, 'lean-io']]);
  });

  it('both refused: the first refusal is thrown, so the shell fails open as before', async () => {
    const one = refusal();
    const two = refusal();
    const show = async (p: ScreenPlan): Promise<void> => {
      throw p === CHOSEN ? one : two;
    };
    await expect(showOrFallBack(CHOSEN, 'io', offer, show)).rejects.toBe(one);
  });

  it('no lean page to offer: the refusal is thrown', async () => {
    const one = refusal();
    await expect(showOrFallBack(CHOSEN, 'io', async () => undefined, () => Promise.reject(one))).rejects.toBe(one);
  });

  it('an error that is not a refusal ends it at once: the lean page is not tried', async () => {
    const broken = new Error('boom');
    const lean = vi.fn(offer);
    await expect(showOrFallBack(CHOSEN, 'io', lean, () => Promise.reject(broken))).rejects.toBe(broken);
    expect(lean).not.toHaveBeenCalled();
  });

  it('a lean page identical to the one refused is not shown again', async () => {
    const show = vi.fn(() => Promise.reject(refusal()));
    await expect(showOrFallBack(CHOSEN, 'io', async () => ({ plan: { ...CHOSEN }, io: 'lean-io' }), show)).rejects.toThrow('screen refused');
    expect(show).toHaveBeenCalledTimes(1);
  });
});

describe('wasRefused', () => {
  it('is true for an error with rule names and false for anything else', () => {
    expect(wasRefused(refusal())).toBe(true);
    expect(wasRefused(new Error('x'))).toBe(false);
    expect(wasRefused({ errors: [] })).toBe(false);
    expect(wasRefused(undefined)).toBe(false);
  });
});
