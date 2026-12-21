/** I5: a plan is shown only with a valid signed pass record for it, or a live sandbox pass. */
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { checkAudited } from '../../src/compile/invariants/audited';
import type { AuditEvidence } from '../../src/compile/invariants/audited';
import type { AuditChecks, AuditRecord, Base64, CatalogHash, PlanHash } from '../../src/types';

const hex = fc.stringMatching(/^[0-9a-f]{64}$/);
const pass: AuditChecks = { axe: { violations: 0, incomplete: 0, rulesVersion: '4.14.1' }, analytic: 'pass' };
const arbBadChecks: fc.Arbitrary<AuditChecks> = fc.oneof(
  fc.integer({ min: 1, max: 9 }).map((n) => ({ ...pass, axe: { ...pass.axe, violations: n } })),
  // axe "incomplete" counts as failure
  fc.integer({ min: 1, max: 9 }).map((n) => ({ ...pass, axe: { ...pass.axe, incomplete: n } })),
  fc.constant<AuditChecks>({ ...pass, analytic: 'fail' }),
);

const record = (planHash: string, catalogHash: string, over: Partial<AuditRecord> = {}): AuditRecord => ({
  planHash: planHash as PlanHash,
  catalogHash: catalogHash as CatalogHash,
  result: 'pass',
  checks: pass,
  ts: '2027-01-04T10:12:00Z',
  keyId: 'ss-2026-12',
  sig: 'AAAA' as Base64,
  ...over,
});
const evidence = (p: string, c: string, rest: Partial<AuditEvidence> = {}): AuditEvidence => ({
  planHash: p as PlanHash,
  catalogHash: c as CatalogHash,
  ...rest,
});

describe('I5 audited: positive', () => {
  it('a verified pass record for this plan and catalog is enough', () => {
    fc.assert(fc.property(hex, hex, (p, c) =>
      checkAudited(evidence(p, c, { record: record(p, c), signatureValid: true })).ok));
  });

  it('a live pass is enough when there is no record', () => {
    fc.assert(fc.property(hex, hex, (p, c) => checkAudited(evidence(p, c, { live: pass })).ok));
  });

  it('a live pass rescues a record that does not verify', () => {
    fc.assert(fc.property(hex, hex, (p, c) =>
      checkAudited(evidence(p, c, { record: record(p, c), signatureValid: false, live: pass })).ok));
  });
});

describe('I5 audited: negative', () => {
  it('no evidence at all fails', () => {
    fc.assert(fc.property(hex, hex, (p, c) => !checkAudited(evidence(p, c)).ok));
  });

  it('an unverified or unchecked signature fails', () => {
    fc.assert(fc.property(hex, hex, fc.constantFrom(false, undefined), (p, c, sv) => {
      const e = evidence(p, c, { record: record(p, c), ...(sv === undefined ? {} : { signatureValid: sv }) });
      return !checkAudited(e).ok;
    }));
  });

  it('a record for another plan or another catalog fails', () => {
    fc.assert(fc.property(hex, hex, hex, (p, c, other) => {
      fc.pre(other !== p && other !== c);
      const a = checkAudited(evidence(p, c, { record: record(other, c), signatureValid: true })).ok;
      const b = checkAudited(evidence(p, c, { record: record(p, other), signatureValid: true })).ok;
      return !a && !b;
    }));
  });

  it('a record whose result or checks are not a pass fails, even when signed', () => {
    fc.assert(fc.property(hex, hex, arbBadChecks, (p, c, bad) => {
      const failed = checkAudited(evidence(p, c, { record: record(p, c, { result: 'fail' }), signatureValid: true })).ok;
      // a record that claims pass while its checks fail contradicts itself
      const lying = checkAudited(evidence(p, c, { record: record(p, c, { checks: bad }), signatureValid: true })).ok;
      return !failed && !lying;
    }));
  });

  it('a failing live audit fails, and says so', () => {
    fc.assert(fc.property(hex, hex, arbBadChecks, (p, c, bad) => {
      const r = checkAudited(evidence(p, c, { live: bad }));
      return !r.ok && r.errors[0]?.detail.startsWith('I5:') === true;
    }));
  });

  it('a failing live audit does not override a missing signature', () => {
    expect(checkAudited(evidence('a'.repeat(64), 'b'.repeat(64), { live: { ...pass, analytic: 'fail' } })).errors[0]?.detail).toContain('live audit failed');
  });
});
