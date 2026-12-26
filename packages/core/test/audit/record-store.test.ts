import { readFileSync } from 'node:fs';
import canonicalize from 'canonicalize';
import { describe, expect, it } from 'vitest';
import type { PublicKeys } from '../../src/audit/attest';
import { auditGate } from '../../src/audit/gate';
import { CHROME_CONTRACT } from '../../src/audit/chrome-contract';
import { RECORDS_FILE, PUBLIC_KEY_FILE, catalogHashOf, loadRecordStore } from '../../src/audit/record-store';
import { migrateAuditRecords } from '../../src/migrate';
import { AUDIT_RECORDS_VERSION } from '../../src/types';
import type { AuditChecks, AuditRecord, CatalogHash, PlanHash } from '../../src/types';
import { PASS, makeSigner } from './attest-helpers';

const SCHEMA: unknown = JSON.parse(readFileSync(new URL('../../schemas/catalog.schema.json', import.meta.url), 'utf8'));
const P1 = 'a'.repeat(64);
const P2 = 'b'.repeat(64);
/** SHA-256 of a text, lower-case hex: the hash computed without the code under test. */
const sha256 = async (text: string): Promise<string> =>
  Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))), (b) => b.toString(16).padStart(2, '0')).join('');
const NOT_RUN: AuditChecks = { axe: { violations: 0, incomplete: 1, rulesVersion: 'not-run' }, analytic: 'fail' };

/** The two files `shapeshift sign` writes, served from memory. A name left out of `files` rejects, as a 404 would. */
const serve = (files: Record<string, unknown>) => async (name: string): Promise<unknown> => {
  if (!(name in files)) throw new Error('404');
  return files[name];
};

async function shipped(): Promise<{ keys: PublicKeys; catalogHash: CatalogHash; records: AuditRecord[]; files: Record<string, unknown> }> {
  const { keys, sign } = await makeSigner();
  const catalogHash = await catalogHashOf(SCHEMA);
  const records = [await sign(P1, catalogHash), await sign(P2, catalogHash, { result: 'fail', checks: NOT_RUN })];
  return { keys, catalogHash, records, files: { [RECORDS_FILE]: { v: AUDIT_RECORDS_VERSION, audit: 'browser-sandbox', site: 'hotel', keyId: 'ss-2026-12', records }, [PUBLIC_KEY_FILE]: { v: 1, keys } } };
}

describe('catalogHashOf', () => {
  it('is SHA-256 of the JCS of the parsed schema, a newline and the chrome contract, as `shapeshift build` computes it (F01 R2)', async () => {
    const expected = await sha256(`${canonicalize(SCHEMA) as string}\n${CHROME_CONTRACT}`);
    expect(await catalogHashOf(SCHEMA)).toBe(expected);
    expect(expected).toMatch(/^[0-9a-f]{64}$/);
    expect(CHROME_CONTRACT).toMatch(/^\S+$/); // a version string, no whitespace: the newline is the only separator
  });

  it('changes when the chrome contract changes, and is not the schema-only hash that v1 records carry', async () => {
    const schemaOnly = await sha256(canonicalize(SCHEMA) as string);
    const otherContract = await sha256(`${canonicalize(SCHEMA) as string}\n${CHROME_CONTRACT}-next`);
    const hash = await catalogHashOf(SCHEMA);
    expect(hash).not.toBe(schemaOnly);
    expect(hash).not.toBe(otherContract);
    expect(otherContract).not.toBe(schemaOnly); // positive control: the three differ for a reason, not by chance
  });

  it('does not depend on key order or on how the file was formatted', async () => {
    expect(await catalogHashOf({ b: 1, a: { d: 2, c: [1, 2] } })).toBe(await catalogHashOf(JSON.parse('{ "a" :{"c":[1,2],\n"d":2}, "b":1 }')));
    expect(await catalogHashOf({ a: 1 })).not.toBe(await catalogHashOf({ a: 2 }));
  });
});

describe('loadRecordStore', () => {
  it('finds a record by planHash, with the keys and the catalog hash to check it against', async () => {
    const s = await shipped();
    const store = await loadRecordStore({ readJson: serve(s.files), catalogSchema: SCHEMA });
    expect(store?.catalogHash).toBe(s.catalogHash);
    expect(store?.keys).toEqual(s.keys);
    expect(store?.recordFor(P1 as PlanHash)).toEqual(s.records[0]);
    expect(store?.recordFor(P2 as PlanHash)).toEqual(s.records[1]);
    expect(store?.recordFor('c'.repeat(64) as PlanHash)).toBeUndefined();
  });

  it('a missing or unreadable file gives null and never throws', async () => {
    const s = await shipped();
    for (const missing of [RECORDS_FILE, PUBLIC_KEY_FILE]) {
      const rest = Object.fromEntries(Object.entries(s.files).filter(([name]) => name !== missing));
      expect(await loadRecordStore({ readJson: serve(rest), catalogSchema: SCHEMA })).toBeNull();
    }
    expect(await loadRecordStore({ readJson: serve({}), catalogSchema: SCHEMA })).toBeNull();
    expect(await loadRecordStore({ readJson: () => { throw new Error('sync'); }, catalogSchema: SCHEMA })).toBeNull();
  });

  it('files that are not what the CLI writes give null', async () => {
    const s = await shipped();
    const bad: unknown[] = [null, 'text', 42, [], {}, { v: 1, records: s.records }, { v: AUDIT_RECORDS_VERSION + 1, records: s.records }, { records: s.records }, { v: AUDIT_RECORDS_VERSION, records: 'x' }, { v: AUDIT_RECORDS_VERSION, records: [] }, { v: AUDIT_RECORDS_VERSION, records: [{ planHash: P1 }] }];
    for (const records of bad) {
      expect(await loadRecordStore({ readJson: serve({ ...s.files, [RECORDS_FILE]: records }), catalogSchema: SCHEMA })).toBeNull();
    }
    for (const keys of [null, {}, { v: 1 }, { v: 1, keys: {} }, { v: 1, keys: { id: 5 } }]) {
      expect(await loadRecordStore({ readJson: serve({ ...s.files, [PUBLIC_KEY_FILE]: keys }), catalogSchema: SCHEMA })).toBeNull();
    }
    expect(await loadRecordStore({ readJson: serve(s.files), catalogSchema: undefined })).toBeNull(); // not JSON: no hash
  });

  it('keeps the well-formed records of a file that also holds bad ones, and the first of a repeated hash', async () => {
    const s = await shipped();
    const [first] = s.records as [AuditRecord];
    const dupe = { ...first, ts: '2027-02-01T00:00:00Z' };
    const junk = { ...first, planHash: 'not-a-hash' };
    const store = await loadRecordStore({ readJson: serve({ ...s.files, [RECORDS_FILE]: { v: AUDIT_RECORDS_VERSION, records: [junk, first, dupe] } }), catalogSchema: SCHEMA });
    expect(store?.recordFor(P1 as PlanHash)).toEqual(first);
    expect(store?.recordFor('not-a-hash' as PlanHash)).toBeUndefined();
  });
});

describe('the store feeding the I5 gate', () => {
  const neverLive = async (): Promise<AuditChecks> => { throw new Error('live audit must not run'); };

  it('a signed pass record for this plan and catalog passes without a live audit', async () => {
    const s = await shipped();
    const store = await loadRecordStore({ readJson: serve(s.files), catalogSchema: SCHEMA });
    const record = store?.recordFor(P1 as PlanHash);
    const r = await auditGate({ planHash: P1 as PlanHash, catalogHash: store?.catalogHash as CatalogHash, ...(record ? { record } : {}) }, { keys: store?.keys ?? {}, liveAudit: neverLive });
    expect(r).toEqual({ ok: true, via: 'signature', errors: [] });
  });

  it('a signed "fail" (build-static) record is not trusted: the live audit decides', async () => {
    const s = await shipped();
    const store = await loadRecordStore({ readJson: serve(s.files), catalogSchema: SCHEMA });
    const record = store?.recordFor(P2 as PlanHash);
    const r = await auditGate({ planHash: P2 as PlanHash, catalogHash: store?.catalogHash as CatalogHash, ...(record ? { record } : {}) }, { keys: store?.keys ?? {}, liveAudit: async () => PASS });
    expect(r).toMatchObject({ ok: true, via: 'live' });
  });

  it('a record bound to another catalog is not trusted', async () => {
    const s = await shipped();
    const store = await loadRecordStore({ readJson: serve(s.files), catalogSchema: { ...(SCHEMA as object), changed: true } });
    const record = store?.recordFor(P1 as PlanHash);
    const r = await auditGate({ planHash: P1 as PlanHash, catalogHash: store?.catalogHash as CatalogHash, ...(record ? { record } : {}) }, { keys: store?.keys ?? {}, liveAudit: async () => PASS });
    expect(r).toMatchObject({ ok: true, via: 'live' });
  });

  it('a record signed before the chrome contract (over the schema alone) is not trusted: the live audit decides (F01 R2)', async () => {
    const { keys, sign } = await makeSigner(); // one key signs both records, so only the hash tells them apart
    const oldHash = (await sha256(canonicalize(SCHEMA) as string)) as CatalogHash;
    const files = {
      [RECORDS_FILE]: { v: AUDIT_RECORDS_VERSION, records: [await sign(P1, oldHash), await sign(P2, await catalogHashOf(SCHEMA))] },
      [PUBLIC_KEY_FILE]: { v: 1, keys },
    };
    const store = await loadRecordStore({ readJson: serve(files), catalogSchema: SCHEMA });
    const gate = (plan: string, liveAudit: () => Promise<AuditChecks>) => {
      const record = store?.recordFor(plan as PlanHash);
      return auditGate({ planHash: plan as PlanHash, catalogHash: store?.catalogHash as CatalogHash, ...(record ? { record } : {}) }, { keys: store?.keys ?? {}, liveAudit });
    };
    expect(store?.recordFor(P1 as PlanHash)).toBeDefined(); // found, but bound to the wrong hash
    let live = 0;
    expect(await gate(P1, async () => (live += 1, PASS))).toMatchObject({ ok: true, via: 'live' });
    expect(live).toBe(1);
    expect(await gate(P2, neverLive)).toEqual({ ok: true, via: 'signature', errors: [] }); // positive control: the same key and file, the current hash
  });

  it('no store (null) means no record: the live audit decides', async () => {
    const r = await auditGate({ planHash: P1 as PlanHash, catalogHash: 'c'.repeat(64) as CatalogHash }, { keys: {}, liveAudit: async () => PASS });
    expect(r).toMatchObject({ ok: true, via: 'live' });
  });
});

describe('the records file version (F01 R2, CLAUDE.md 4.6)', () => {
  it('the current version migrates to itself; an older one has no step and must be regenerated; a newer one is from the future', () => {
    expect(migrateAuditRecords({ v: AUDIT_RECORDS_VERSION, records: [] })).toMatchObject({ ok: true, from: AUDIT_RECORDS_VERSION, to: AUDIT_RECORDS_VERSION });
    expect(migrateAuditRecords({ v: 1, records: [] })).toMatchObject({ ok: false, reason: 'unsupported' });
    expect(migrateAuditRecords({ v: AUDIT_RECORDS_VERSION + 1 })).toMatchObject({ ok: false, reason: 'future' });
    expect(migrateAuditRecords({ records: [] })).toMatchObject({ ok: false, reason: 'invalid' });
  });

  it('a v1 file is read as no records, so every screen is audited live', async () => {
    const s = await shipped();
    const v1 = { ...s.files, [RECORDS_FILE]: { v: 1, audit: 'browser-sandbox', site: 'hotel', keyId: 'ss-2026-12', records: s.records } };
    expect(await loadRecordStore({ readJson: serve(v1), catalogSchema: SCHEMA })).toBeNull();
    expect(await loadRecordStore({ readJson: serve(s.files), catalogSchema: SCHEMA })).not.toBeNull(); // the same records at the current version load
  });
});
