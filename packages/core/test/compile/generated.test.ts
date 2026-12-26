// The committed generated validators (tools/build-validators.mjs) are what browsers load. They are
// checked here for behaviour only; that they match the current schemas is `build-validators --check`.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import * as generated from '../../src/compile/generated/validators.generated';
import type { Validators } from '../../src/compile/validate';
import { validatePlan } from '../../src/compile/validate';
import { hotelJson } from '../flow/hotel';

const shipped: Validators = generated;
const plan = {
  v: 2, catalog: '0.4.0', step: 'review', class: 'C2',
  nodes: [{ c: 'ss-heading', level: 1, text: 'review.title' }, { c: 'ss-status' }],
  moreDetails: [], source: 'cache',
};

describe('shipped (generated) validators', () => {
  it('accept a valid plan, a page of a split step, and reject unknown shapes', () => {
    expect(validatePlan(plan, shipped.plan).ok).toBe(true);
    expect(validatePlan({ ...plan, page: { index: 1, count: 2 } }, shipped.plan).ok).toBe(true);
    expect(validatePlan({ ...plan, page: { index: 2, count: 2 } }, shipped.plan).ok).toBe(false);
    expect(validatePlan({ ...plan, extra: 1 }, shipped.plan).ok).toBe(false);
    expect(validatePlan({ ...plan, nodes: [{ c: 'ss-marquee' }] }, shipped.plan).ok).toBe(false);
    expect(validatePlan({ ...plan, nodes: [{ c: 'ss-heading', level: 1, text: 'A literal sentence' }] }, shipped.plan).ok).toBe(false);
  });

  it('accept a review whose group has a name (D-95) and reject a literal name', () => {
    const review = (label: string) => ({
      ...plan,
      nodes: [{ c: 'ss-heading', level: 1, text: 'review.title' }, { c: 'ss-review', groups: [{ id: 'stay', label, lines: [{ term: 'review.room', value: '$data.q.room' }] }] }],
    });
    expect(validatePlan(review('review.group.stay'), shipped.plan).ok).toBe(true);
    expect(validatePlan(review('Guest details'), shipped.plan).ok).toBe(false);
  });

  it('accept and reject the other three contracts', () => {
    const table = { meta: { locale: 'en-IN', version: 1 }, 'a.b': { text: 'x ⟦N1⟧', params: ['n'] } };
    const glossary = { version: 1, names: {}, locked: { 'T.a': { en: 'A', hi: 'B' } } };
    const record = {
      planHash: 'c'.repeat(64), catalogHash: 'd'.repeat(64), result: 'pass',
      checks: { axe: { violations: 0, incomplete: 0, rulesVersion: '4.14.1' }, analytic: 'pass' },
      ts: '2027-01-04T10:12:00Z', keyId: 'k1', sig: `${'Q'.repeat(86)}==`,
    };
    expect(shipped.copyTable(table)).toBe(true);
    expect(shipped.copyTable({ ...table, 'Bad Key': { text: 'x' } })).toBe(false);
    expect(shipped.glossary(glossary)).toBe(true);
    expect(shipped.glossary({ ...glossary, locked: { nope: { en: 'A', hi: 'B' } } })).toBe(false);
    expect(shipped.auditRecord(record)).toBe(true);
    expect(shipped.auditRecord({ ...record, sig: 'short' })).toBe(false);
  });

  it('accept the hotel flow and site spec that flow/load.ts and flow/site-spec.ts load, and reject broken ones', () => {
    const spec: unknown = JSON.parse(readFileSync(new URL('../../../../sites/hotel/shapeshift-spec.json', import.meta.url), 'utf8'));
    expect(shipped.flowGraph(hotelJson)).toBe(true);
    expect(shipped.flowGraph({ ...(hotelJson as object), steps: [] })).toBe(false);
    expect(shipped.flowGraph({ ...(hotelJson as object), extra: 1 })).toBe(false);
    expect(shipped.siteSpec(spec)).toBe(true);
    expect(shipped.siteSpec({ ...(spec as object), version: 2 })).toBe(false);
    expect(shipped.siteSpec({ ...(spec as object), extra: 1 })).toBe(false);
  });

  it('accept a vault value in a review line (D-111) and reject it in any other slot', () => {
    const review = (value: string) => ({
      ...plan,
      nodes: [{ c: 'ss-heading', level: 1, text: 'review.title' }, { c: 'ss-review', groups: [{ id: 'guest', lines: [{ term: 'review.name', value }] }] }],
    });
    expect(validatePlan(review('$vault.guestName'), shipped.plan).ok).toBe(true);
    expect(validatePlan(review('$vault.a.b'), shipped.plan).ok).toBe(false);
    const block = { ...plan, nodes: [{ c: 'ss-heading', level: 1, text: 'review.title' }, { c: 'ss-text-block', text: '$vault.guestName' }] };
    expect(validatePlan(block, shipped.plan).ok).toBe(false);
  });
});
