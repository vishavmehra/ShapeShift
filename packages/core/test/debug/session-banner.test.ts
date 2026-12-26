import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { isTestSession, SESSION_PARAM } from '../../src/debug/session-banner';

describe('isTestSession (the ?ss_session=Pn banner switch)', () => {
  it('a participant label in a build that allows it asks for the banner', () => {
    for (const id of ['P1', 'P7', 'P12', 'P105']) expect(isTestSession(`?${SESSION_PARAM}=${id}&x=1`, true)).toBe(true);
  });

  it('production: the same link shows nothing (a real visitor must not be told nothing is really booked)', () => {
    expect(isTestSession(`?${SESSION_PARAM}=P3`, false)).toBe(false);
  });

  it('negative: no parameter, a repeated one, a bad label or an empty value show nothing', () => {
    for (const search of ['', '?', '?x=1', `?${SESSION_PARAM}=`, `?${SESSION_PARAM}=P`, `?${SESSION_PARAM}=p3`, `?${SESSION_PARAM}=P3x`, `?${SESSION_PARAM}=3`, `?${SESSION_PARAM}=P1&${SESSION_PARAM}=P2`, `?${SESSION_PARAM}=<b>P1</b>`]) {
      expect(isTestSession(search, true), search).toBe(false);
    }
  });

  it('property: not allowed means false, whatever the query says', () => {
    fc.assert(fc.property(fc.string(), (search) => !isTestSession(search, false)));
  });

  it('property: allowed, only a single P-and-digits value asks for it', () => {
    fc.assert(
      fc.property(fc.string(), (value) => {
        const asked = isTestSession(`?${SESSION_PARAM}=${encodeURIComponent(value)}`, true);
        return asked === /^P[0-9]+$/.test(value);
      }),
    );
    fc.assert(fc.property(fc.nat(100_000), (n) => isTestSession(`?${SESSION_PARAM}=P${n}`, true)));
  });
});
