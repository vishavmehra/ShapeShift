// The messages between the CLI (Node) and the audit page (browser). Types only; both sides import
// this file, so a change on one side fails the typecheck on the other.
import type { AuditChecks, CopyTableFile, Glossary, JsonValue, ScreenPlan } from '../../core/src/types';
import type { Chrome } from '../../core/src/compile/render/chrome';
import type { Mode } from '../../core/src/shell/modes';

/** Sent once per page: everything a screen needs to draw, apart from the plan. */
export interface PageSetup {
  readonly copyFile: CopyTableFile;
  readonly effects: readonly (readonly [string, string])[];
  readonly glossary: Glossary;
  readonly data: Readonly<Record<string, JsonValue>>;
  /** Leaf names whose values are prices (`x-ss-kind`), drawn with `currency`. */
  readonly priceLeaves: readonly string[];
  readonly currency: string;
  /** Stylesheets (absolute URLs) the audit frame links, as the page does. */
  readonly stylesheets: readonly string[];
}

export interface RunJob {
  readonly plan: ScreenPlan;
  readonly mode: Mode;
  readonly viewport: { readonly width: number; readonly height: number };
  /** What the shell draws around this plan (progress, Undo, Help). It sits outside the plan hash, so it is audited with the plan (F01). */
  readonly chrome?: Chrome;
}

/** `error` names a rule or a copy key, never page content or a value. */
export type RunResult =
  | { readonly ok: true; readonly checks: AuditChecks; readonly rules: readonly string[] }
  | { readonly ok: false; readonly error: string };

export interface AuditPageApi {
  setup(s: PageSetup): string | null;
  run(job: RunJob): Promise<RunResult>;
}

declare global {
  interface Window {
    ssAuditPlans?: AuditPageApi;
  }
}
