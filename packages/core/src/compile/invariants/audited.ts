// I5 Audited (technical-doc §5.5): a plan is shown only with evidence, either a signed pass
// record for exactly this plan and catalog, or a live sandbox pass in this session. PURE: the
// Ed25519 check happens in audit/attest.ts and arrives here as `signatureValid`.
import type { AuditChecks, AuditRecord, CatalogHash, PlanHash } from '../../types';
import { checksPass } from '../../audit/checks';
import { resultOf, violation } from '../violation';
import type { InvariantResult } from '../violation';

export interface AuditEvidence {
  readonly planHash: PlanHash;
  readonly catalogHash: CatalogHash;
  readonly record?: AuditRecord;
  /** Outcome of `verifyAuditRecord`; absent means it was not run, which counts as not valid. */
  readonly signatureValid?: boolean;
  /** Result of a sandbox audit of this plan in this session. */
  readonly live?: AuditChecks;
}

function recordFault(e: AuditEvidence, r: AuditRecord): string | undefined {
  if (e.signatureValid !== true) return 'record signature not verified';
  if (r.planHash !== e.planHash) return 'record is for a different plan';
  if (r.catalogHash !== e.catalogHash) return 'record is for a different catalog';
  if (r.result !== 'pass') return 'record result is not pass';
  if (!checksPass(r.checks)) return 'record checks contradict its result';
  return undefined;
}

export function checkAudited(e: AuditEvidence): InvariantResult {
  const signed = e.record === undefined ? 'no signed record' : recordFault(e, e.record);
  if (signed === undefined) return resultOf([]);
  if (e.live === undefined) return resultOf([violation('I5', signed)]);
  if (checksPass(e.live)) return resultOf([]);
  return resultOf([violation('I5', `${signed}; live audit failed`)]);
}
