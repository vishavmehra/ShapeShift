// The layout half of "Why this screen" (technical-doc §6.1, layout/why.ts), kept by plan identity.
// The screen source solves a step and checks its pages; this remembers, for each page object it returns,
// how to explain the solve. The shell's start reads it for the page that was actually drawn, so a lean fallback
// page or a teach-back question (which no solve made here) has none, and the preset is the one of the mode on
// show when the screen is committed. Nothing is built until a screen is committed, and the report is built from
// values the shell already holds in memory (the derived presentation); it keeps none of them (R6, layout/why.ts).
import { buildLayoutWhy } from '../layout/why';
import type { SolveInput, Solved } from '../layout/spec';
import type { LayoutWhy, PresetId, ScreenPlan } from '../types';

const explain = new WeakMap<ScreenPlan, (preset: PresetId) => LayoutWhy>();

/** `pages` are the checked pages of the step `solved` came from (`input.step` is the spec that was solved). */
export function noteLayout(pages: readonly ScreenPlan[], input: SolveInput, solved: Solved): void {
  for (const page of pages) explain.set(page, (preset) => buildLayoutWhy(input, solved, preset));
}

/** The layout report for a page the screen source returned, for the preset of the mode it is shown in; undefined when none was solved for it. */
export function layoutOfPlan(plan: ScreenPlan, preset: PresetId): LayoutWhy | undefined {
  try {
    return explain.get(plan)?.(preset);
  } catch {
    return undefined; // a report that cannot be built is no report: the screen is shown all the same
  }
}
