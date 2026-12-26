// What the shell draws around a plan, on its own say-so and never the model's: "Step n of m", Undo while the
// flow allows it, and the Help footer (A-042, A-081, A-083, WCAG 3.2.6). The renderer turns this into catalog
// elements (compile/render/chrome.ts). PURE.
import { stepProgress } from '../compile/progress';
import type { Chrome } from '../compile/render/chrome';
import { undoOffer } from '../compile/undo-offer';
import { screenProgress, type ScreenCount } from './screen-progress';
import { RECONCILE, type FlowState, type GraphIndex } from '../flow/state';
import type { ActionName, CopyKey, FlowGraph, StepId } from '../types';
import type { Mode } from './modes';

/**
 * The site's undo label. Its `boundTo` must be the undo action: the renderer refuses a label that belongs to
 * another action (I7), so a wrong or missing key stops the screen and the page fails open, never a mislabelled button.
 */
export const UNDO_LABEL_KEY = 'action.undo.label' as CopyKey;

/**
 * The irreversible action whose reconcile read failed ("We could not check", S-13, B-129): its review stays on the screen with the
 * action's button paused and a way to check again. Null at any other time, and for a write (a write has no reconcile).
 */
export function pausedAction(ix: GraphIndex, s: FlowState): ActionName | null {
  return s.phase === 'still_unknown' && s.step === RECONCILE && s.unresolved !== null && ix.reviewFor.has(s.unresolved) ? s.unresolved : null;
}

export function chromeFor(graph: FlowGraph, state: FlowState, step: StepId, mode: Mode, o: { readonly counted?: boolean; readonly screens?: ScreenCount | undefined; readonly unsure?: ActionName | null } = {}): Chrome {
  // Lean has no count (assets.md 9A); the teach-back screen is not a counted step. Counted by screens when the shell says which are.
  const progress = mode === 'lean' || o.counted === false ? null : o.screens === undefined ? stepProgress(graph, step) : screenProgress(graph, step, o.screens);
  const undo = undoOffer(graph, state);
  return {
    help: true, // every screen, every mode, the same place (3.2.6)
    ...(progress === null ? {} : { progress }),
    ...(undo === null ? {} : { undo: { label: UNDO_LABEL_KEY, action: undo } }),
    ...(o.unsure == null ? {} : { unsure: o.unsure }),
  };
}
