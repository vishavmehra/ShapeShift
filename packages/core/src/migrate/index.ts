// Version migration entry point (technical-doc §3.4, CLAUDE.md §4.6). Pure.
// Every versioned contract has a chain of `up` steps from older versions. A breaking change bumps
// the version and adds a step here; a contract with no step is still at its first version.
import { AUDIT_RECORDS_VERSION, PLAN_VERSION } from '../types';
import type { SsError } from '../types';

export interface MigrationStep {
  readonly from: number;
  /** Returns the same shape at version `from + 1`. */
  readonly up: (input: Readonly<Record<string, unknown>>) => Record<string, unknown>;
}

export type MigrationResult =
  | { readonly ok: true; readonly value: unknown; readonly from: number; readonly to: number }
  | { readonly ok: false; readonly reason: 'future' | 'unsupported' | 'invalid'; readonly error: SsError };

interface Contract {
  readonly name: string;
  /** JSON field that carries the version. */
  readonly field: string;
  readonly current: number;
  readonly steps: readonly MigrationStep[];
}

/** FlowGraph: old versions are rejected with a clear error, the owner regenerates with `infer`. */
export const FLOW_GRAPH_CONTRACT: Contract = { name: 'FlowGraph', field: 'version', current: 1, steps: [] };
/** SiteSpec (sites/<site>/shapeshift-spec.json, D-69): old versions are rejected, the owner updates the file. */
export const SITE_SPEC_CONTRACT: Contract = { name: 'SiteSpec', field: 'version', current: 1, steps: [] };
/**
 * ScreenPlan (D-98): v1 listed `moreDetails` as data paths only; v2 also allows `{ path, term }`. Every v1 entry is
 * still a valid v2 entry, so the step changes nothing but the version: a cached v1 plan loads as it is.
 */
export const PLAN_CONTRACT: Contract = { name: 'ScreenPlan', field: 'v', current: PLAN_VERSION, steps: [{ from: 1, up: (plan) => ({ ...plan }) }] };
/** NeedsProfile: a future version is ignored and onboarding is offered (flow.md F-09). */
export const PROFILE_CONTRACT: Contract = { name: 'NeedsProfile', field: 'v', current: 1, steps: [] };

/**
 * Audit records file (`attest/records.json`, F01 R2). v1 records were signed over catalogHash = SHA-256(JCS(schema)); v2 folds the chrome contract in
 * (audit/chrome-contract.ts). No step: a signature covers catalogHash, so an old record cannot be rewritten without the signing key. A v1 file is refused
 * ("regenerate it": `shapeshift attest`), and the browser meanwhile treats it as no records, so every screen is audited live (fail closed, I5).
 */
export const AUDIT_RECORDS_CONTRACT: Contract = { name: 'AuditRecords', field: 'v', current: AUDIT_RECORDS_VERSION, steps: [] };

const fail = (c: Contract, reason: 'future' | 'unsupported' | 'invalid', detail: string): MigrationResult => ({
  ok: false,
  reason,
  error: { code: 'VALIDATION', detail: `${c.name}: ${detail}`, at: 'migrate' },
});

export function migrate(contract: Contract, input: unknown): MigrationResult {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) return fail(contract, 'invalid', 'not an object');
  let value = input as Record<string, unknown>;
  const from = value[contract.field];
  if (typeof from !== 'number' || !Number.isInteger(from)) return fail(contract, 'invalid', `missing integer ${contract.field}`);
  if (from > contract.current) return fail(contract, 'future', `version ${from} is newer than ${contract.current}`);
  for (let v = from; v < contract.current; v++) {
    const step = contract.steps.find((s) => s.from === v);
    if (!step) return fail(contract, 'unsupported', `no migration from version ${v}; regenerate it`);
    value = { ...step.up(value), [contract.field]: v + 1 };
  }
  return { ok: true, value, from, to: contract.current };
}

export const migrateFlowGraph = (input: unknown): MigrationResult => migrate(FLOW_GRAPH_CONTRACT, input);
export const migrateProfile = (input: unknown): MigrationResult => migrate(PROFILE_CONTRACT, input);
export const migratePlan = (input: unknown): MigrationResult => migrate(PLAN_CONTRACT, input);
export const migrateAuditRecords = (input: unknown): MigrationResult => migrate(AUDIT_RECORDS_CONTRACT, input);
