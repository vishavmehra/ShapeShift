// AuditRecord v2 and WhyReport (api-contracts §6, §10F). Ed25519 over JCS(AuditSignedMessage).
import type { ClassId } from './derived';
import type { PresetId } from './profile';
import type { SafeText } from './copy';
import type { ActionName, Base64, Brand, IsoTimestamp } from './primitives';
import type { PlanSource } from './screen-plan';
import type { LayoutWhy } from './why';

/**
 * The `v` of the records file `shapeshift sign` writes (`attest/records.json`). v1: catalogHash = SHA-256(JCS(schema)). v2 (F01 R2):
 * catalogHash = SHA-256(JCS(schema) + "\n" + CHROME_CONTRACT), so a record also says which chrome the audit drew around the plan.
 * A v1 file cannot be migrated (the signature covers catalogHash; signing needs the CI key): regenerate it (migrate/index.ts).
 */
export const AUDIT_RECORDS_VERSION = 2 as const;

/** SHA-256(JCS(plan without `source`)), lower-case hex. */
export type PlanHash = Brand<string, 'PlanHash'>;
/** Hash of the catalog schema and the chrome contract a plan was audited against (`catalogHashOf`, audit/record-store.ts). */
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

/**
 * What "Why this screen" shows for a screen that has been shown (technical-doc §6.1: preset, structural class, the ability
 * values used, layout source, plan hash, audit record and result, each control's bound action, the hidden-details count).
 * Contains no PII, no answer values and no profile fields.
 *
 * `ability` is the size and the chunk limit the layout used: numbers the visitor sees on the screen (a button's size, how many
 * fields at a time), never a measured value (no Fitts intercept or slope, no error rate; R6). It is set when the shell passes the
 * layout half (`layout`), so it is absent until `buildLayoutWhy` is called from the shell.
 * `layout` is the layout half (D-110, `types/why.ts`): the choices of the solver in whole numbers and bands, drawn by `ss-why`.
 * `bindings` are the screen's own buttons: the words as the screen shows them (copy keys only, so no visitor value) and the action each drives.
 */
export interface WhyShown {
  readonly shown: true;
  readonly preset?: PresetId;
  readonly classId: ClassId;
  readonly ability?: { readonly targetPx: number; readonly chunkLimit: number | null };
  readonly planSource: PlanSource;
  readonly planHash: PlanHash;
  /** The catalog the plan was audited against, when the shell says which (the gate's evidence). */
  readonly catalogHash?: CatalogHash;
  /** `null` when the shell reported no audit evidence for this plan (it was still checked before it was shown: the gate fails closed). */
  readonly audit: {
    readonly result: AuditResult;
    readonly verified: boolean;
    readonly ts?: IsoTimestamp;
  } | null;
  readonly bindings: readonly WhyBinding[];
  readonly hiddenDetails: number;
  readonly layout?: LayoutWhy;
}

/** `explain()` before any screen has been shown: there is nothing to report yet. */
export interface WhyNone {
  readonly shown: false;
}

export type WhyReport = WhyShown | WhyNone;
