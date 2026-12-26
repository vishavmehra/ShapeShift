// The I5 gate (technical-doc §5.5): "audit or verify signature". Verify a shipped record first;
// only if that is not enough, run the live sandbox audit. Fails closed: any doubt means the
// plan is not shown.
import { checkAudited } from '../compile/invariants/audited';
import type { AuditEvidence } from '../compile/invariants/audited';
import type { Spans } from '../obs/spans';
import type { AuditChecks, AuditRecord, CatalogHash, PlanHash, SsError } from '../types';
import { verifyAuditRecord } from './attest';
import type { PublicKeys } from './attest';

export interface GateInput {
  readonly planHash: PlanHash;
  readonly catalogHash: CatalogHash;
  /** The signed record shipped with the plan, if any. */
  readonly record?: AuditRecord;
}

export interface GateDeps {
  readonly keys: PublicKeys;
  /** Runs the sandbox audit for this plan (audit/sandbox.ts) and returns its checks. */
  readonly liveAudit: () => Promise<AuditChecks>;
  /** One `ss.audit` span per call: the plan hash, then the violation count when it ends (architecture §13). Never content. Absent: none. */
  readonly spans?: Spans;
}

export interface GateResult {
  readonly ok: boolean;
  readonly via: 'signature' | 'live' | 'none';
  readonly errors: readonly SsError[];
}

/** What the live audit found, as one count for the span: axe violations, axe "incomplete" (a failure), and a failed analytic check. */
const countOf = (c: AuditChecks): number => c.axe.violations + c.axe.incomplete + (c.analytic === 'fail' ? 1 : 0);

export async function auditGate(input: GateInput, deps: GateDeps): Promise<GateResult> {
  const span = deps.spans?.start('ss.audit', { planHash: input.planHash });
  let violations = 0;
  try {
    const result = await decide(input, deps, (n) => (violations = n));
    // A refusal never reports zero, whatever the checks held (a thrown audit has no checks to count).
    violations = result.ok ? violations : Math.max(violations, 1);
    return result;
  } finally {
    span?.end({ violations });
  }
}

async function decide(input: GateInput, deps: GateDeps, found: (violations: number) => void): Promise<GateResult> {
  const base: AuditEvidence = { planHash: input.planHash, catalogHash: input.catalogHash };
  let signed: AuditEvidence = base;
  if (input.record !== undefined) {
    const outcome = await verifyAuditRecord(input.record, deps.keys);
    signed = { ...base, record: input.record, signatureValid: outcome === 'valid' };
    if (checkAudited(signed).ok) return { ok: true, via: 'signature', errors: [] };
  }
  let live: AuditChecks;
  try {
    live = await deps.liveAudit();
  } catch {
    return { ok: false, via: 'none', errors: checkAudited(signed).errors };
  }
  found(countOf(live));
  const final = checkAudited({ ...signed, live });
  return { ok: final.ok, via: final.ok ? 'live' : 'none', errors: final.errors };
}
