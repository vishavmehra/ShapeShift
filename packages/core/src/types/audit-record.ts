// AuditRecord v1 and WhyReport (api-contracts §6, §10F). Ed25519 over JCS(AuditSignedMessage).
import type { ClassId } from './derived';
import type { PresetId } from './profile';
import type { SafeText } from './copy';
import type { ActionName, Base64, Brand, IsoTimestamp } from './primitives';
import type { PlanSource } from './screen-plan';

/** SHA-256(JCS(plan without `source`)), lower-case hex. */
export type PlanHash = Brand<string, 'PlanHash'>;
/** Hash of the catalog (components + schema) a plan was audited against. */
export type CatalogHash = Brand<string, 'CatalogHash'>;

export type AuditResult = 'pass' | 'fail';

export interface AxeCheck {
  readonly violations: number;
  /** Axe "incomplete" counts as a failure. */
  readonly incomplete: number;
  readonly rulesVersion: string;
}

export interface AuditChecks {
  readonly axe: AxeCheck;
  readonly analytic: AuditResult;
}

export interface AuditRecord {
  readonly planHash: PlanHash;
  readonly catalogHash: CatalogHash;
  readonly result: AuditResult;
  readonly checks: AuditChecks;
  readonly ts: IsoTimestamp;
  /** Public key id, for example `ss-2026-12`. */
  readonly keyId: string;
  readonly sig: Base64;
}

/** The fields the signature covers. */
export type AuditSignedMessage = Pick<AuditRecord, 'planHash' | 'catalogHash' | 'result' | 'ts'>;

export interface WhyBinding {
  readonly label: SafeText;
  readonly action: ActionName;
}

/** What "Why this screen" shows. Contains no PII and no answer values. */
export interface WhyReport {
  readonly preset?: PresetId;
  readonly classId: ClassId;
  readonly ability: { readonly targetPx: number; readonly chunkLimit: number | null };
  readonly planSource: PlanSource;
  readonly planHash: PlanHash;
  /** `null` when no audit record exists for this plan (for example a live plan not yet audited). */
  readonly audit: {
    readonly result: AuditResult;
    readonly verified: boolean;
    readonly ts: IsoTimestamp;
  } | null;
  readonly bindings: readonly WhyBinding[];
  readonly hiddenDetails: number;
}
