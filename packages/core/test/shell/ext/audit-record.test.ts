// The always-on half of the debug tools (shell/ext/audit-record.ts; T-701): `ShapeShift.debug.currentAuditRecord()` returns the signed record the gate
// carried for the screen on show, or null; it is there in production (it holds hashes and a signature only) and goes away when the shell stops.
import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { currentAuditRecord } from '../../../src/debug/audit-record';
import type { ScreenShown } from '../../../src/shell/extensions';
import { auditRecordExtension } from '../../../src/shell/ext/audit-record';

const RECORD = {
  planHash: 'a'.repeat(64), catalogHash: 'b'.repeat(64), result: 'pass', checks: { axe: { violations: 0, incomplete: 0, rulesVersion: '4.10.2' }, analytic: 'pass' },
  ts: '2027-01-02T03:04:05Z', keyId: 'ss-2026-12', sig: `${'A'.repeat(86)}==`,
};
const screen = (gate?: unknown): ScreenShown => ({ step: 's', mode: 'lean', locale: 'en-IN', root: {}, plan: {}, source: {}, ...(gate === undefined ? {} : { gate }) }) as unknown as ScreenShown;
const api = (): { debug: { currentAuditRecord(): unknown } } | undefined => Reflect.get(globalThis, 'ShapeShift') as never;

let stop: (() => void) | void;
afterEach(() => {
  if (typeof stop === 'function') stop();
  stop = undefined;
  vi.unstubAllGlobals();
});

describe('audit record extension', () => {
  it('puts ShapeShift.debug.currentAuditRecord on the page at boot and takes it off when the shell stops', () => {
    expect(api()).toBeUndefined();
    stop = auditRecordExtension.onBoot?.({} as never);
    expect(typeof api()?.debug.currentAuditRecord).toBe('function');
    if (typeof stop === 'function') stop();
    stop = undefined;
    expect(api()).toBeUndefined();
  });

  it('the page reads the record of the screen on show: the signed one, then none for a live-audited screen', () => {
    stop = auditRecordExtension.onBoot?.({} as never);
    expect(api()?.debug.currentAuditRecord()).toBeNull();
    auditRecordExtension.onScreen?.(screen({ via: 'signature', catalogHash: RECORD.catalogHash, record: RECORD }));
    expect(api()?.debug.currentAuditRecord()).toEqual(RECORD);
    expect(currentAuditRecord()).toEqual(RECORD);
    auditRecordExtension.onScreen?.(screen({ via: 'live', catalogHash: RECORD.catalogHash }));
    expect(api()?.debug.currentAuditRecord()).toBeNull();
  });

  it('a record that is not a well-formed AuditRecord, or has anything extra, is never exposed', () => {
    stop = auditRecordExtension.onBoot?.({} as never);
    auditRecordExtension.onScreen?.(screen({ via: 'signature', record: { ...RECORD, label: 'Asha Rao' } }));
    expect(api()?.debug.currentAuditRecord()).toBeNull();
    auditRecordExtension.onScreen?.(screen({ via: 'signature', record: 'x' }));
    expect(api()?.debug.currentAuditRecord()).toBeNull();
  });

  it('a stopped shell has no screen on show: the record is forgotten', () => {
    stop = auditRecordExtension.onBoot?.({} as never);
    auditRecordExtension.onScreen?.(screen({ via: 'signature', record: RECORD }));
    expect(currentAuditRecord()).not.toBeNull();
    if (typeof stop === 'function') stop();
    stop = undefined;
    expect(currentAuditRecord()).toBeNull();
  });

  it('it is on in production too: the extension reads no build flag, so a production build keeps it (security.md §9L)', () => {
    vi.stubGlobal('__SS_ALLOW_FAULTS__', false);
    stop = auditRecordExtension.onBoot?.({} as never);
    auditRecordExtension.onScreen?.(screen({ via: 'signature', record: RECORD }));
    expect(api()?.debug.currentAuditRecord()).toEqual(RECORD);
    const code = readFileSync(new URL('../../../src/shell/ext/audit-record.ts', import.meta.url), 'utf8').split('\n').filter((l) => !l.trimStart().startsWith('//')).join('\n');
    expect(code).not.toContain('__SS_ALLOW_FAULTS__');
  });
});
