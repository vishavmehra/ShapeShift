// LayoutWhy v1: the honest, code-derived answer to "why does this screen look like this?"
// Built by `layout/why.ts` from the solver's input and output, with no model and no I/O.
//
// Privacy (R6): shown on this device only. It must never reach a prompt, a span, a log, a peer or
// storage (a guard test keeps `obs/` and `ports/` away from it). It holds no raw ability value:
// the pointer is a three-way band, the time is whole seconds, and every other number is one the
// screen already shows (target size, spacing, chunk limit, page count). Like ScreenPlan it is
// string-free: the UI turns each field into a `why.*` copy key.
//
// Not the same as `WhyReport` (audit-record.ts), which reports the plan's source, hash and audit
// result. This one explains the layout choices; the two are shown together.
import type { ClassId, StructClass } from './derived';
import type { PresetId } from './profile';
import type { StepId } from './primitives';
import type { ComponentName } from './screen-plan';

/**
 * Why an option was not used.
 *  - `floor`      below the size the preset or the visitor's tap accuracy needs (the monotonic
 *                 rule: more difficulty never gives a smaller target).
 *  - `cost`       the layout model estimated it as slower.
 *  - `limit`      it would put more on a screen than the chunk limit allows (a hard budget).
 *  - `invariant`  it would hide something (I6): cards that cannot say how many more there are.
 *  - `catalog`    the loaded catalog does not offer the component (I1).
 */
export type WhyReason = 'floor' | 'cost' | 'limit' | 'invariant' | 'catalog';

export type WhyRejection =
  | { readonly kind: 'target'; readonly px: number; readonly reason: 'floor' | 'cost' }
  | { readonly kind: 'pages'; readonly count: number; readonly reason: 'limit' | 'cost' }
  | {
      readonly kind: 'choice';
      readonly component: ComponentName;
      readonly reason: 'invariant' | 'catalog';
    };

/** Pointer speed against the preset default, as the solver binned it (ability-bins.ts). */
export type PointerBand = 'faster' | 'typical' | 'slower';

export interface WhyTarget {
  /** The size the layout was costed with; equals `Solved.targetPx`. */
  readonly px: number;
  /** The smallest size allowed (`Derived.tokens.targetPx`). */
  readonly floorPx: number;
  /** `raised`: above the preset's own default, because of tap accuracy or a lighter chunking need. */
  readonly floorFrom: 'preset' | 'raised';
  /** Space between controls. */
  readonly gapPx: number;
  readonly pointer: PointerBand;
}

export interface LayoutWhy {
  readonly v: 1;
  readonly step: StepId;
  /** Absent when the profile names no preset. */
  readonly preset?: PresetId;
  readonly classId: ClassId;
  /** The five layout choices of the class: chunking, choice, nav, modality, scan. */
  readonly structural: StructClass;
  /** Most fields (or review groups) on one screen; `null` means no limit. */
  readonly chunkLimit: number | null;
  /** Screens the step was cut into. */
  readonly pages: number;
  readonly target: WhyTarget;
  /** What the layout model optimised: its time estimate for the whole step, in whole seconds. */
  readonly estimateS: number;
  /** The nearest options that were not taken, each with its reason. */
  readonly rejected: readonly WhyRejection[];
}
