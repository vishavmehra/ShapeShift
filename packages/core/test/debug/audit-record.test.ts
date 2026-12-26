// `ShapeShift.debug.currentAuditRecord()` (debug/audit-record.ts; T-701, api-contracts §9, security.md §9L): only a well-formed record is kept, as a frozen
// copy of exactly its fields (two hashes, result, check counts, time, key id, signature), and the reader is put on the page without touching a page
// that already has its own `ShapeShift`.
import { afterEach, describe, expect, it } from 'vitest';
import { currentAuditRecord, installDebugApi, recordFrom, recordOfScreen, rememberRecord } from '../../src/debug/audit-record';

const RECORD = {
  planHash: 'a'.repeat(64),
  catalogHash: 'b'.repeat(64),
  result: 'pass',
  checks: { axe: { violations: 0, incomplete: 0, rulesVersion: '4.10.2' }, analytic: 'pass' },
  ts: '2027-01-02T03:04:05Z',
  keyId: 'ss-2026-12',
  sig: `${'A'.repeat(86)}==`,
};

afterEach(() => rememberRecord(null));

describe('recordFrom', () => {
  it('keeps a well-formed record as a frozen copy with exactly the AuditRecord fields', () => {
    const copy = recordFrom(RECORD);
    expect(copy).toEqual(RECORD);
    expect(copy).not.toBe(RECORD);
    expect(Object.isFrozen(copy)).toBe(true);
    expect(Object.isFrozen(copy?.checks)).toBe(true);
    expect(Object.isFrozen(copy?.checks.axe)).toBe(true);
    expect(Object.keys(copy ?? {}).sort()).toEqual(['catalogHash', 'checks', 'keyId', 'planHash', 'result', 'sig', 'ts']);
  });

  it('a change to the original afterwards does not reach the copy', () => {
    const original = JSON.parse(JSON.stringify(RECORD)) as typeof RECORD;
    const copy = recordFrom(original);
    original.result = 'fail';
    original.checks.axe.violations = 9;
    expect(copy?.result).toBe('pass');
    expect(copy?.checks.axe.violations).toBe(0);
  });

  it.each([
    ['an extra field (page content would be one)', { ...RECORD, label: 'Asha Rao' }],
    ['a missing signature', { ...RECORD, sig: undefined }],
    ['a plan hash that is not SHA-256 hex', { ...RECORD, planHash: 'nothex' }],
    ['a signature of the wrong length', { ...RECORD, sig: 'AAAA==' }],
    ['a time that is not ISO UTC', { ...RECORD, ts: 'yesterday' }],
    ['an unknown result', { ...RECORD, result: 'maybe' }],
    ['extra check fields', { ...RECORD, checks: { ...RECORD.checks, dom: '<p>x</p>' } }],
    ['null', null],
    ['a string', 'record'],
    ['a list', [RECORD]],
  ])('refuses %s', (_name, value) => {
    expect(recordFrom(value)).toBeNull();
  });
});

describe('recordOfScreen and the one remembered record', () => {
  it('reads the record the gate carried for a committed screen', () => {
    expect(recordOfScreen({ gate: { via: 'signature', record: RECORD } })).toEqual(RECORD);
  });

  it.each([{}, { gate: null }, { gate: { via: 'live' } }, { gate: { record: { ...RECORD, extra: 1 } } }, { gate: 'x' }])('%j gives null (a live-audited screen has no signed record)', (screen) => {
    expect(recordOfScreen(screen)).toBeNull();
  });

  it('currentAuditRecord is null before any screen, the last screen\'s record after one, and null again once forgotten', () => {
    expect(currentAuditRecord()).toBeNull();
    rememberRecord(recordFrom(RECORD));
    expect(currentAuditRecord()).toEqual(RECORD);
    rememberRecord(null);
    expect(currentAuditRecord()).toBeNull();
  });
});

describe('installDebugApi', () => {
  it('puts ShapeShift.debug.currentAuditRecord on the host, read only and not listed', () => {
    const host: object = {};
    const remove = installDebugApi(host);
    const api = Reflect.get(host, 'ShapeShift') as { debug: { currentAuditRecord(): unknown } };
    expect(typeof api.debug.currentAuditRecord).toBe('function');
    expect(Object.keys(host)).toEqual([]);
    expect(Object.isFrozen(api)).toBe(true);
    expect(() => Object.assign(api.debug, { currentAuditRecord: () => RECORD })).toThrow();
    rememberRecord(recordFrom(RECORD));
    expect(api.debug.currentAuditRecord()).toEqual(RECORD);
    remove();
    expect(Reflect.get(host, 'ShapeShift')).toBeUndefined();
  });

  it('adds `debug` to a ShapeShift object that has none, and takes only its own part off again', () => {
    const existing = { other: 1 };
    const host = { ShapeShift: existing };
    const remove = installDebugApi(host);
    expect(Reflect.get(existing, 'debug')).toBeDefined();
    remove();
    expect(host.ShapeShift).toBe(existing);
    expect('debug' in existing).toBe(false);
    expect(existing.other).toBe(1);
  });

  it.each([
    ['a ShapeShift that already has debug', { ShapeShift: { debug: 'theirs' } }],
    ['a ShapeShift that is not an object', { ShapeShift: 'theirs' }],
    ['a sealed ShapeShift', { ShapeShift: Object.freeze({}) }],
  ])('leaves %s alone and does not throw', (_name, host) => {
    const before = JSON.stringify(host);
    expect(() => installDebugApi(host)()).not.toThrow();
    expect(JSON.stringify(host)).toBe(before);
  });

  it('a host that refuses a new property (frozen) does not throw: the page just has no DevTools check', () => {
    expect(() => installDebugApi(Object.freeze({}))()).not.toThrow();
  });
});
