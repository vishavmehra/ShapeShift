import { describe, expect, it } from 'vitest';
import { auditGate } from '../../src/audit/gate';
import type { AuditChecks, CatalogHash, PlanHash } from '../../src/types';
import { makeSigner, PASS } from './attest-helpers';

const P = 'a'.repeat(64) as PlanHash;
const C = 'b'.repeat(64) as CatalogHash;
const FAIL: AuditChecks = { ...PASS, axe: { ...PASS.axe, incomplete: 1 } };

describe('auditGate (I5)', () => {
  it('a verified record passes without running a live audit', async () => {
    const { keys, sign } = await makeSigner();
    let ran = 0;
    const r = await auditGate({ planHash: P, catalogHash: C, record: await sign(P, C) }, { keys, liveAudit: async () => (ran += 1, PASS) });
    expect(r).toEqual({ ok: true, via: 'signature', errors: [] });
    expect(ran).toBe(0);
  });

  it('no record: a passing live audit is enough', async () => {
    const { keys } = await makeSigner();
    const r = await auditGate({ planHash: P, catalogHash: C }, { keys, liveAudit: async () => PASS });
    expect(r.via).toBe('live');
    expect(r.ok).toBe(true);
  });

  it('a record for another plan falls back to live, and is not trusted', async () => {
    const { keys, sign } = await makeSigner();
    const other = 'c'.repeat(64);
    const r = await auditGate({ planHash: P, catalogHash: C, record: await sign(other, C) }, { keys, liveAudit: async () => FAIL });
    expect(r.ok).toBe(false);
    expect(r.via).toBe('none');
    expect(r.errors[0]?.detail).toContain('I5:');
  });

  it('a forged record with a passing live audit still passes only via the live audit', async () => {
    const { keys, sign } = await makeSigner();
    const forged = { ...(await sign(P, C)), result: 'fail' as const };
    const r = await auditGate({ planHash: P, catalogHash: C, record: forged }, { keys, liveAudit: async () => PASS });
    expect(r).toMatchObject({ ok: true, via: 'live' });
  });

  it('a failing or throwing live audit fails closed', async () => {
    const { keys } = await makeSigner();
    expect((await auditGate({ planHash: P, catalogHash: C }, { keys, liveAudit: async () => FAIL })).ok).toBe(false);
    const thrown = await auditGate({ planHash: P, catalogHash: C }, { keys, liveAudit: async () => { throw new Error('x'); } });
    expect(thrown).toMatchObject({ ok: false, via: 'none' });
  });
});
