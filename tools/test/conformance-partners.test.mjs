// tools/conformance.mjs reads a partner site's published files over the network. A production partner that
// is not deployed yet (D-134: committed files name production origins only) must be skipped, loudly,
// until SS_PARTNERS_LIVE=1. tools/lib/partners.mjs holds that decision.
import { describe, expect, it } from 'vitest';
import { partnerPlan } from '../lib/partners.mjs';

describe('partnerPlan', () => {
  const prod = 'https://shapeshift-hotel.pages.dev';

  it('skips a production partner by default and says it is not deployed yet', () => {
    const plan = partnerPlan(prod, {});
    expect(plan.run).toBe(false);
    expect(plan.reason).toMatch(/production partner not deployed yet/);
    expect(plan.reason).toMatch(/SS_PARTNERS_LIVE=1/);
  });
  it.each(['', '0', 'true', 'yes', ' 1'])('only the exact value 1 turns the check on (%j skips)', (value) => {
    expect(partnerPlan(prod, { SS_PARTNERS_LIVE: value }).run).toBe(false);
  });
  it('checks a production partner when SS_PARTNERS_LIVE=1', () => {
    expect(partnerPlan(prod, { SS_PARTNERS_LIVE: '1' })).toEqual({ run: true });
  });
  it.each(['http://localhost:8881', 'http://127.0.0.1:8882/x', 'http://[::1]:8883'])('a localhost partner is never checked, even when live (%s)', (url) => {
    const plan = partnerPlan(url, { SS_PARTNERS_LIVE: '1' });
    expect(plan.run).toBe(false);
    expect(plan.reason).toMatch(/localhost/);
  });
  it('reads process.env when no environment is passed', () => {
    const before = process.env.SS_PARTNERS_LIVE;
    try {
      delete process.env.SS_PARTNERS_LIVE;
      expect(partnerPlan(prod).run).toBe(false);
      process.env.SS_PARTNERS_LIVE = '1';
      expect(partnerPlan(prod).run).toBe(true);
    } finally {
      if (before === undefined) delete process.env.SS_PARTNERS_LIVE;
      else process.env.SS_PARTNERS_LIVE = before;
    }
  });
});
