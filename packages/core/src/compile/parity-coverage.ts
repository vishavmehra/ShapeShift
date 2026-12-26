// The information-parity coverage meter (design-doc P3, audit.md AQ15 / F3, T-199): the same facts I6 checks, counted so a
// report can say "9 facts on the original page: 7 shown, 2 under More details, 0 missing". I6 (invariants/parity.ts) stays
// the gate; this only measures, for the conformance report and the build log. Fields compare by leaf name. PURE.
import { pathOf } from '../types';
import { asPages } from './pages';
import type { PlanOrPages } from './pages';
import { lastSegment, shownFields } from './plan-walk';
import type { ParityContext } from './invariants/parity';

export interface ParityCoverage {
  /** Distinct facts the original page presents. */
  readonly original: number;
  /** Facts drawn on the shaped screen (or its pages). */
  readonly shown: number;
  /** Facts one step away, under a counted More details, and not also drawn. */
  readonly hidden: number;
  /** Facts that are neither: each one is an I6 failure. */
  readonly missing: readonly string[];
  /** `(shown + hidden) / original`, 1 when the original has no facts. Exactly 1 means nothing is lost. */
  readonly ratio: number;
}

/** What the shaped screen does with each fact of the original, for one step. */
export function parityCoverage(input: PlanOrPages, ctx: ParityContext): ParityCoverage {
  const pages = asPages(input);
  const drawn = new Set(pages.flatMap((p) => [...shownFields(p, ctx.copy)]));
  const behind = new Set(pages.flatMap((p) => p.moreDetails.map((d) => lastSegment(pathOf(d)))));
  const original = [...new Set(ctx.originalFields)];
  const shown = original.filter((f) => drawn.has(f));
  const hidden = original.filter((f) => !drawn.has(f) && behind.has(f));
  const missing = original.filter((f) => !drawn.has(f) && !behind.has(f));
  return { original: original.length, shown: shown.length, hidden: hidden.length, missing, ratio: original.length === 0 ? 1 : (shown.length + hidden.length) / original.length };
}

/** One plain line for a log or a report: counts only, never a value. */
export function coverageLine(step: string, c: ParityCoverage): string {
  return `${step}: ${c.original} facts, ${c.shown} shown, ${c.hidden} under More details, ${c.missing.length} missing`;
}
