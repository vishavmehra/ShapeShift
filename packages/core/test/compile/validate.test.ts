import { describe, expect, it } from 'vitest';
import {
  validateAuditRecord,
  validateCopyTableFile,
  validateGlossary,
  validatePlan,
} from '../../src/compile/validate';
import { PLAN_MAX_BYTES } from '../../src/config/thresholds';
import { schemaSet, validators } from './schemas';

const plan = {
  v: 2,
  catalog: '0.4.0',
  step: 'choose_room',
  class: 'C3',
  nodes: [
    { c: 'ss-heading', level: 1, text: 'step.room.title', params: { N1: '$data.search_rooms.count' } },
    { c: 'ss-button', label: 'action.choose.label', bind: { action: '$flow.choose' } },
  ],
  moreDetails: ['room.accessibilityNotes'],
  source: 'shipped',
};

const bad: [string, (p: Record<string, unknown>) => void][] = [
  ['previous version (migrate it first)', (p) => (p['v'] = 1)],
  ['future version', (p) => (p['v'] = 3)],
  ['non-numeric catalog major', (p) => (p['catalog'] = 'x')],
  ['unknown class', (p) => (p['class'] = 'C11')],
  ['unknown source', (p) => (p['source'] = 'model')],
  ['extra field', (p) => (p['html'] = '<b>x</b>')],
  ['missing moreDetails', (p) => delete p['moreDetails']],
  ['empty nodes', (p) => (p['nodes'] = [])],
  ['unknown component (I1)', (p) => (p['nodes'] = [{ c: 'div' }])],
  ['literal text (I4)', (p) => (p['nodes'] = [{ c: 'ss-heading', level: 1, text: 'Pick a room' }])],
  ['duplicate moreDetails', (p) => (p['moreDetails'] = ['a.b', 'a.b'])],
  ['more detail with no term', (p) => (p['moreDetails'] = [{ path: 'a.b' }])],
  ['more detail with a literal term (I4)', (p) => (p['moreDetails'] = [{ path: 'a.b', term: 'Floor' }])],
  ['more detail with an extra field', (p) => (p['moreDetails'] = [{ path: 'a.b', term: 'a.term', html: 'x' }])],
];

describe('validatePlan', () => {
  it('accepts the api-contracts plan shape', () => {
    expect(validatePlan(plan, validators.plan).ok).toBe(true);
  });

  it.each(bad)('rejects %s', (_name, mutate) => {
    const copy = structuredClone(plan) as Record<string, unknown>;
    mutate(copy);
    const r = validatePlan(copy, validators.plan);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors.every((e) => e.code === 'VALIDATION')).toBe(true);
  });

  it('accepts a path and a { path, term } entry side by side (D-98)', () => {
    const mixed = { ...plan, moreDetails: ['room.floor', { path: 'room.accessibilityNotes', term: 'assistant.label.accessibility' }] };
    expect(validatePlan(mixed, validators.plan).ok).toBe(true);
  });

  it('accepts a page of a split step and rejects a malformed or out-of-range page (D-64)', () => {
    const ok = (page: unknown) => validatePlan({ ...plan, page }, validators.plan).ok;
    expect(ok({ index: 0, count: 2 })).toBe(true);
    expect(ok({ index: 2, count: 3 })).toBe(true);
    for (const bad of [
      { index: 2, count: 2 }, // index must be below count
      { index: 5, count: 3 },
      { index: -1, count: 2 },
      { index: 0, count: 1 }, // a step of one page is not split
      { index: 0.5, count: 2 },
      { index: 0 },
      { count: 2 },
      { index: 0, count: 2, label: 'x' },
      'first',
    ]) {
      expect(ok(bad), JSON.stringify(bad)).toBe(false);
    }
  });

  it('pins the plan to a catalog version string like 0.4.0, not a bare major (D-72)', () => {
    const pin = (catalog: unknown) => validatePlan({ ...plan, catalog }, validators.plan).ok;
    expect(pin('0.4.0')).toBe(true);
    expect(pin('12.0.4')).toBe(true);
    for (const bad of ['1', '0.3', 'v0.4.0', '0.4.0-beta', '', 3]) expect(pin(bad), String(bad)).toBe(false);
  });

  it('rejects a plan over the size limit', () => {
    const nodes = Array.from({ length: 200 }, () => plan.nodes[1]);
    const big = { ...plan, nodes };
    expect(JSON.stringify(big).length).toBeGreaterThan(PLAN_MAX_BYTES);
    expect(validatePlan(big, validators.plan).ok).toBe(false);
  });

  it('error detail names rules and fields, never values', () => {
    const r = validatePlan({ ...plan, html: 'SECRET-VALUE-123' }, validators.plan);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(JSON.stringify(r.errors)).not.toContain('SECRET-VALUE-123');
  });
});

describe('copy table, glossary and audit record schemas', () => {
  const table = {
    meta: { locale: 'en-IN', version: 1, reviewedBy: 'teammate', reviewedOn: '2027-01-02' },
    'step.dates.title': { text: 'When do you arrive?' },
    'action.book_room.label': { text: 'Book ⟦P1⟧', boundTo: 'book_room', params: ['roomName'] },
  };
  const glossary = {
    version: 1,
    names: { garden: { en: 'Garden room', hi: 'Garden room' } },
    locked: { 'T.nonRefundable': { en: 'Non-refundable', hi: 'वापसी योग्य नहीं' } },
  };
  const record = {
    planHash: 'a'.repeat(64),
    catalogHash: 'b'.repeat(64),
    result: 'pass',
    checks: { axe: { violations: 0, incomplete: 0, rulesVersion: '4.14.1' }, analytic: 'pass' },
    ts: '2027-01-04T10:12:00Z',
    keyId: 'ss-2026-12',
    sig: `${'A'.repeat(86)}==`,
  };

  it('accepts well-formed documents', () => {
    expect(validateCopyTableFile(table, validators.copyTable).ok).toBe(true);
    expect(validateGlossary(glossary, validators.glossary).ok).toBe(true);
    expect(validateAuditRecord(record, validators.auditRecord).ok).toBe(true);
  });

  it('rejects structural faults', () => {
    const t = validators.copyTable;
    expect(validateCopyTableFile({ ...table, 'Bad Key': { text: 'x' } }, t).ok).toBe(false);
    expect(validateCopyTableFile({ ...table, 'a.b': { text: '' } }, t).ok).toBe(false);
    expect(validateCopyTableFile({ ...table, 'a.b': { text: 'x', html: 1 } }, t).ok).toBe(false);
    const noMeta = Object.fromEntries(Object.entries(table).filter(([k]) => k !== 'meta'));
    expect(validateCopyTableFile(noMeta, t).ok).toBe(false);
    const g = validators.glossary;
    expect(validateGlossary({ ...glossary, locked: { nonRefundable: glossary.locked['T.nonRefundable'] } }, g).ok).toBe(false);
    expect(validateGlossary({ ...glossary, names: { x: { en: 'a⟦N1⟧', hi: 'b' } } }, g).ok).toBe(false);
    const a = validators.auditRecord;
    expect(validateAuditRecord({ ...record, sig: 'short' }, a).ok).toBe(false);
    expect(validateAuditRecord({ ...record, planHash: 'ABC' }, a).ok).toBe(false);
    expect(validateAuditRecord({ ...record, checks: { ...record.checks, axe: { violations: -1, incomplete: 0, rulesVersion: 'x' } } }, a).ok).toBe(false);
    expect(validateAuditRecord({ ...record, extra: 1 }, a).ok).toBe(false);
  });

  it('keeps the shipped en.json copy table valid', async () => {
    const { readFileSync } = await import('node:fs');
    const en = JSON.parse(readFileSync(new URL('../../src/copy/en.json', import.meta.url), 'utf8')) as unknown;
    expect(validateCopyTableFile(en, validators.copyTable).ok).toBe(true);
  });
});

describe('schema set', () => {
  it('compiles in strict mode with the catalog under its alias', () => {
    expect(Object.keys(schemaSet).sort()).toEqual(['auditRecord', 'catalog', 'copyTable', 'flowGraph', 'glossary', 'plan', 'profile', 'siteSpec']);
    expect(typeof validators.flowGraph).toBe('function');
    expect(typeof validators.siteSpec).toBe('function');
    expect(typeof validators.plan).toBe('function');
  });
});
