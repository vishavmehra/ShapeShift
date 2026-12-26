// Which screens of a mode the layout search lays out, and the spec each one is searched as. Core's `modeScreens` (flow/mode-screen.ts)
// is the one list of what the shell shows in a mode, so a searched layout is a screen a visitor can really be given:
//   single  one step, one spec: searched as it is.
//   run     lean and large-simple ask the questions that lead into one read together (D-156). The solver keeps as many of the run's steps as
//           fit ONE page (`solveRun`); the search lays out that merged spec, and a layout of it must stay one page too.
// The lean room page (`stay-list`, `stay-held`) is composed from two solved specs (layout/compose.ts); the search does not vary it, and the
// solver's own pages for it are in the build set already (build.ts). PURE: no model, no DOM.
import type { ModeScreen } from '../../../core/src/flow/mode-screen';
import { modeScreens } from '../../../core/src/flow/mode-screen';
import type { StepSpecContext } from '../../../core/src/flow/step-spec';
import { mergeForms } from '../../../core/src/layout/merge';
import { solveRun } from '../../../core/src/layout/merge-solve';
import type { CatalogView, ScreenSpec } from '../../../core/src/layout/spec';
import type { Derived, SsError, StepId } from '../../../core/src/types';

/** A screen the search varies. */
export type Searched = Extract<ModeScreen, { readonly kind: 'single' | 'run' }>;

export type SearchedScreens =
  | { readonly ok: true; readonly byStep: ReadonlyMap<string, Searched> }
  | { readonly ok: false; readonly errors: readonly SsError[] };

/** The searchable screens of the mode `derived` stands for, by the step each starts at. */
export function searchedScreens(ctx: Omit<StepSpecContext, 'writeScreens'>, derived: Derived): SearchedScreens {
  const got = modeScreens(ctx, derived);
  if (!got.ok) return got;
  const byStep = new Map<string, Searched>();
  for (const s of got.screens) if (s.kind === 'single' || s.kind === 'run') byStep.set(s.step, s);
  return { ok: true, byStep };
}

/** What one visitor's solver lays out for a screen: the spec, and the steps whose fields it holds (the answers I6 asks about). */
export interface ScreenKit {
  readonly spec: ScreenSpec;
  readonly ids: readonly StepId[];
  /** How many steps the screen holds; above 1 the screen must stay one page. */
  readonly count: number;
}

export type KitResult = { readonly ok: true; readonly kit: ScreenKit } | { readonly ok: false; readonly detail: string };

/** The spec the solver would lay out for this visitor: the step's own, or the run as far as it fits one page (merge-solve.ts, the shell's rule). */
export function kitFor(s: Searched, derived: Derived, catalog: CatalogView, viewportHeightPx: number): KitResult {
  if (s.kind === 'single') return { ok: true, kit: { spec: s.spec, ids: s.steps, count: 1 } };
  const first = s.spec;
  if (first.kind !== undefined && first.kind !== 'form') return { ok: true, kit: { spec: first, ids: [s.step], count: 1 } };
  const solved = solveRun(first, s.offer, { derived, catalog, viewportHeightPx });
  if (!solved.ok) return { ok: false, detail: solved.detail ?? solved.reason };
  if (solved.count < 2) return { ok: true, kit: { spec: first, ids: [s.step], count: 1 } };
  const merged = mergeForms(first, s.offer.rest.slice(0, solved.count - 1), derived, s.offer.title);
  return { ok: true, kit: { spec: merged.spec, ids: s.offer.ids.slice(0, merged.count), count: merged.count } };
}
