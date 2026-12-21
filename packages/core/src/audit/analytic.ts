// Our own fast checks (glossary: "Analytic checks": target size, focus order, names), run on
// facts the browser adapter collects from the sandbox frame. PURE: the rules never touch the DOM,
// so they are unit tested here and only the collector needs a browser.
import type { AuditResult } from '../types';

export interface ControlFact {
  readonly name: string;
  readonly width: number;
  readonly height: number;
}

export interface AnalyticFacts {
  readonly controls: readonly ControlFact[];
  /** Heading levels in document order. */
  readonly headings: readonly number[];
  readonly liveRegions: number;
  /** Elements anywhere with `tabindex` above 0: they reorder focus away from reading order. */
  readonly positiveTabIndex: number;
}

export interface AnalyticLimits {
  /** Smallest allowed target edge in CSS px (the mode's `tokens.targetPx`). */
  readonly minTargetPx: number;
  readonly maxLiveRegions: number;
}

export const ANALYTIC_RULES = [
  'target-size',
  'control-name',
  'focus-order',
  'heading-one',
  'heading-order',
  'live-regions',
] as const;
export type AnalyticRule = (typeof ANALYTIC_RULES)[number];

/** Every rule the facts break, each once. Empty means pass. */
export function analyticFailures(facts: AnalyticFacts, limits: AnalyticLimits): AnalyticRule[] {
  const failed = new Set<AnalyticRule>();
  for (const c of facts.controls) {
    if (c.width < limits.minTargetPx || c.height < limits.minTargetPx) failed.add('target-size');
    if (c.name.trim() === '') failed.add('control-name');
  }
  if (facts.positiveTabIndex > 0) failed.add('focus-order');
  if (facts.headings.filter((l) => l === 1).length !== 1) failed.add('heading-one');
  facts.headings.forEach((level, i) => {
    const before = facts.headings[i - 1];
    if (before !== undefined && level > before + 1) failed.add('heading-order');
  });
  if (facts.liveRegions > limits.maxLiveRegions) failed.add('live-regions');
  return ANALYTIC_RULES.filter((r) => failed.has(r));
}

export const analyticResult = (failures: readonly AnalyticRule[]): AuditResult =>
  failures.length === 0 ? 'pass' : 'fail';
