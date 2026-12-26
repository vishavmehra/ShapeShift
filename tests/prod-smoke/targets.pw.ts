/** The target and refusal rules of the production smoke run (support/targets.ts). Pure: no browser, no network. */
import { expect, test } from '@playwright/test';
import { refusal, resolveTargets } from './support/targets';

const PROD = 'https://shapeshift-hotel.pages.dev';

test.describe('resolveTargets', () => {
  test('no BASE_URL is the local dev hotel, taxi and Steward on the next two ports', () => {
    expect(resolveTargets({})).toEqual({ hotel: 'http://localhost:8781', taxi: 'http://localhost:8782', steward: 'http://localhost:8783', local: true });
  });
  test('a deployed hotel gives its taxi and Steward by name, and is not local', () => {
    expect(resolveTargets({ BASE_URL: `${PROD}/some/path` })).toEqual({
      hotel: PROD, taxi: 'https://shapeshift-taxi.pages.dev', steward: 'https://shapeshift-steward.pages.dev', local: false,
    });
  });
  test('the overrides win, and a host that cannot be derived must name them', () => {
    const odd = resolveTargets({ BASE_URL: 'https://stay.example', SS_SMOKE_TAXI_URL: 'https://cab.example', SS_SMOKE_STEWARD_URL: 'https://me.example' });
    expect(odd).toMatchObject({ hotel: 'https://stay.example', taxi: 'https://cab.example', steward: 'https://me.example' });
    expect(() => resolveTargets({ BASE_URL: 'https://stay.example' })).toThrow(/SS_SMOKE_TAXI_URL/);
  });
  test('plain http is accepted on localhost only; a typo never becomes a default', () => {
    expect(() => resolveTargets({ BASE_URL: 'http://stay.example' })).toThrow(/https/);
    expect(() => resolveTargets({ BASE_URL: 'not a url' })).toThrow(/BASE_URL/);
    expect(resolveTargets({ BASE_URL: 'http://127.0.0.1:9100' }).steward).toBe('http://127.0.0.1:9102');
  });
});

test.describe('refusal', () => {
  test('localhost needs nothing', () => {
    expect(refusal(resolveTargets({}), {})).toBe('');
  });
  test('a deployed origin is refused unless SS_SMOKE_REAL is exactly 1', () => {
    const t = resolveTargets({ BASE_URL: PROD });
    for (const real of [undefined, '', '0', 'true', 'yes']) expect(refusal(t, { SS_SMOKE_REAL: real })).toMatch(/refusing to run against/);
    expect(refusal(t, { SS_SMOKE_REAL: '1' })).toBe('');
  });
  test('one deployed site among local ones still counts as deployed', () => {
    const t = resolveTargets({ SS_SMOKE_STEWARD_URL: 'https://shapeshift-steward.pages.dev' });
    expect(t.local).toBe(false);
    expect(refusal(t, {})).not.toBe('');
  });
});
