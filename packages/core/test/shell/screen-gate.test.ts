// What the surface hands the I5 gate (shell/screen-gate.ts): a signed record shipped for exactly this plan
// skips the live audit; a missing record, no store, a record for another plan or catalog, or a bad
// signature runs the live audit. The gate itself is audit/gate.ts; here the shell's wiring is the subject.
import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { auditGate } from '../../src/audit/gate';
import { PUBLIC_KEY_FILE, RECORDS_FILE, catalogHashOf, loadRecordStore } from '../../src/audit/record-store';
import { gateFor } from '../../src/shell/screen-gate';
import { AUDIT_RECORDS_VERSION } from '../../src/types';
import type { AuditChecks, Base64, PlanHash } from '../../src/types';
import { PASS, makeSigner } from '../audit/attest-helpers';

const SCHEMA: unknown = JSON.parse(readFileSync(new URL('../../schemas/catalog.schema.json', import.meta.url), 'utf8'));
const SHOWN = 'a'.repeat(64) as PlanHash;
const OTHER = 'b'.repeat(64) as PlanHash;
const LIVE: AuditChecks = PASS;

/** The surface's audit for one screen: the live audit is a spy, so "skipped" is something to assert. */
async function audit(sources: Parameters<typeof gateFor>[0], plan: PlanHash) {
  const live = vi.fn(async () => LIVE);
  const gate = gateFor(sources, plan);
  const verdict = await auditGate(gate.input, { keys: gate.keys, liveAudit: live });
  return { verdict, live };
}

async function store(over: { catalogSchema?: unknown; planHash?: PlanHash } = {}) {
  const { keys, sign } = await makeSigner();
  const signedFor = await catalogHashOf(SCHEMA);
  const record = await sign(over.planHash ?? SHOWN, signedFor);
  const files: Record<string, unknown> = {
    [RECORDS_FILE]: { v: AUDIT_RECORDS_VERSION, audit: 'browser-sandbox', site: 'hotel', keyId: 'ss-2026-12', records: [record] },
    [PUBLIC_KEY_FILE]: { v: 1, keys },
  };
  const records = await loadRecordStore({ readJson: async (n) => files[n], catalogSchema: over.catalogSchema ?? SCHEMA });
  return { records, record };
}

describe('the gate input of one screen', () => {
  it('a matching signed record skips the live audit', async () => {
    const { records } = await store();
    expect(records).not.toBeNull();
    const { verdict, live } = await audit({ records }, SHOWN);
    expect(verdict).toMatchObject({ ok: true, via: 'signature' });
    expect(live).not.toHaveBeenCalled();
  });

  it('a plan with no shipped record is audited live', async () => {
    const { records } = await store();
    const { verdict, live } = await audit({ records }, OTHER);
    expect(verdict).toMatchObject({ ok: true, via: 'live' });
    expect(live).toHaveBeenCalledTimes(1);
  });

  it('no store at all (no attest/ folder) is audited live, as before records existed', async () => {
    for (const records of [null, undefined]) {
      const { verdict, live } = await audit({ records }, SHOWN);
      expect(verdict).toMatchObject({ ok: true, via: 'live' });
      expect(live).toHaveBeenCalledTimes(1);
    }
  });

  it('a record signed for another catalog does not count, and the screen is audited live', async () => {
    const { records } = await store({ catalogSchema: { not: 'the catalog the record was signed for' } });
    const { verdict, live } = await audit({ records }, SHOWN);
    expect(verdict.via).toBe('live');
    expect(live).toHaveBeenCalledTimes(1);
  });

  it('a record whose signature does not verify does not count, and the screen is audited live', async () => {
    const { records, record } = await store();
    const forged = { ...record, sig: record.sig.replace(/^./, record.sig.startsWith('A') ? 'B' : 'A') as Base64 };
    const tampered = { ...records, recordFor: () => forged } as unknown as NonNullable<typeof records>;
    const { verdict, live } = await audit({ records: tampered }, SHOWN);
    expect(verdict.via).toBe('live');
    expect(live).toHaveBeenCalledTimes(1);
  });

  it('a store replaces the loose keys and catalog hash; without one they are used as given', async () => {
    const { records } = await store();
    const given = gateFor({ records, keys: { other: 'x' as Base64 } }, SHOWN);
    expect(Object.keys(given.keys)).toEqual(Object.keys(records?.keys ?? {}));
    expect(given.input.catalogHash).toBe(records?.catalogHash);
    const loose = gateFor({ keys: { k: 'v' as Base64 } }, SHOWN);
    expect(loose.keys).toEqual({ k: 'v' });
    expect(loose.input.catalogHash).toBe('unsigned');
    expect(loose.input.record).toBeUndefined();
  });
});
