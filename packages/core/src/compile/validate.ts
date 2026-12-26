// Ajv-backed validation, shipped form. This file never imports Ajv: browsers load validators
// generated at build time (validators-build.ts), because the CSP has no 'unsafe-eval'
// (architecture.md §6) and Ajv compiles with `new Function`.
import type { AuditRecord, CopyTableFile, Glossary, ScreenPlan, SsError } from '../types';
import { PLAN_MAX_BYTES } from '../config/thresholds';

export interface ValidationIssue {
  readonly instancePath: string;
  readonly keyword: string;
  readonly params?: Readonly<Record<string, unknown>>;
}

/** Structural subset of an Ajv `ValidateFunction`, so generated and runtime validators both fit. */
export interface ValidateFn {
  (data: unknown): boolean;
  errors?: readonly ValidationIssue[] | null;
}

export interface Validators {
  readonly plan: ValidateFn;
  readonly copyTable: ValidateFn;
  readonly glossary: ValidateFn;
  readonly auditRecord: ValidateFn;
  readonly flowGraph: ValidateFn;
  readonly siteSpec: ValidateFn;
  readonly profile: ValidateFn;
}

export type Checked<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly errors: readonly SsError[] };

/** Rule and field names only (R6): Ajv messages can echo values, so they are never used. */
export function issuesToErrors(issues: readonly ValidationIssue[] | null | undefined, at: string): SsError[] {
  const list = issues ?? [];
  if (list.length === 0) return [{ code: 'VALIDATION', detail: 'rejected', at }];
  return list.map((i) => {
    const extra = i.params?.['additionalProperty'];
    const name = typeof extra === 'string' ? ` (${extra})` : '';
    return { code: 'VALIDATION', detail: `${i.keyword} at ${i.instancePath || '/'}${name}`, at };
  });
}

function check<T>(input: unknown, validate: ValidateFn, at: string): Checked<T> {
  if (validate(input)) return { ok: true, value: input as T };
  return { ok: false, errors: issuesToErrors(validate.errors, at) };
}

/** Schema, then the 4 KB size limit (api-contracts §5) and the page range (D-64). */
export function validatePlan(input: unknown, validate: ValidateFn): Checked<ScreenPlan> {
  const at = 'compile.validate.plan';
  const shape = check<ScreenPlan>(input, validate, at);
  if (!shape.ok) return shape;
  if (new TextEncoder().encode(JSON.stringify(input)).length > PLAN_MAX_BYTES) {
    return { ok: false, errors: [{ code: 'VALIDATION', detail: 'maxBytes at /', at }] };
  }
  const page = shape.value.page;
  if (page !== undefined && page.index >= page.count) {
    return { ok: false, errors: [{ code: 'VALIDATION', detail: 'page index beyond count at /page', at }] };
  }
  return shape;
}

export const validateCopyTableFile = (input: unknown, v: ValidateFn): Checked<CopyTableFile> =>
  check(input, v, 'compile.validate.copyTable');
export const validateGlossary = (input: unknown, v: ValidateFn): Checked<Glossary> =>
  check(input, v, 'compile.validate.glossary');
export const validateAuditRecord = (input: unknown, v: ValidateFn): Checked<AuditRecord> =>
  check(input, v, 'compile.validate.auditRecord');
