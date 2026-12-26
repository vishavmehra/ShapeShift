// Turns axe-core output into the AuditRecord `axe` check. PURE. axe is self-hosted (installed
// from node_modules and bundled as audit-axe.js, never from a CDN) and loaded lazily by the
// browser adapter (dom-sandbox.ts).
import type { AxeCheck } from '../types';

/**
 * The tags the runtime gate runs: WCAG 2.2 A and AA, and nothing else (performance.md section 4.2; decision NEW-11).
 * Rules outside these tags stay off, so best-practice never refuses a screen a visitor is waiting for.
 * VERIFY IN AXE: tag names exist in axe-core 4.14.1 (`wcag22aa` found in axe.min.js).
 */
export const AXE_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'] as const;

/** CI and test-time scans (originals, public pages, catalog tests) add best practices (accessibility.md section 2). Stricter; never shipped. */
export const AXE_TAGS_CI = [...AXE_TAGS, 'best-practice'] as const;

/** The slice of an axe `AxeResults` object we read. */
export interface AxeResultsLike {
  readonly violations: readonly { readonly id: string }[];
  readonly incomplete: readonly { readonly id: string }[];
  readonly passes: readonly unknown[];
  readonly testEngine?: { readonly version?: string };
}

export interface AxeSummary {
  readonly check: AxeCheck;
  /** Rule ids that failed or could not be decided, for the build log. Never page content. */
  readonly rules: readonly string[];
}

/**
 * Incomplete counts as a failure. A run that decided nothing at all (no passes, no violations,
 * no incomplete) means the frame was empty or hidden, so it is also a failure, not a pass.
 */
export function summariseAxe(results: AxeResultsLike): AxeSummary {
  const nothingRan =
    results.passes.length === 0 && results.violations.length === 0 && results.incomplete.length === 0;
  return {
    check: {
      violations: results.violations.length,
      incomplete: results.incomplete.length + (nothingRan ? 1 : 0),
      rulesVersion: results.testEngine?.version ?? 'unknown',
    },
    rules: [...results.violations, ...results.incomplete].map((r) => r.id),
  };
}
