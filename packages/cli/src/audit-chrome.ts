// What the shell draws around a plan, for the build-time audit (F01). "Step n of m", Undo and the Help footer
// sit outside the plan hash, so an audit of the plan alone would never see them, and a signed record that lets
// the browser skip its live audit would leave them unchecked. This gives every audit job the chrome the shell
// would give that screen: core's own `chromeFor`, from the flow graph, the mode and a flow state in which every
// undoable write has succeeded (the state in which Undo is offered; the largest chrome a screen can have). Nothing is decided here.
// PURE: no browser, no file.
import type { Chrome } from '../../core/src/compile/render/chrome';
import { initialState } from '../../core/src/flow/state';
import type { FlowState } from '../../core/src/flow/state';
import { chromeFor } from '../../core/src/shell/chrome';
import { deriveFor } from '../../core/src/shell/modes';
import type { Mode } from '../../core/src/shell/modes';
import { screenCountOf } from '../../core/src/shell/screen-progress';
import { createScreens } from '../../core/src/shell/screens';
import type { ScreenSource } from '../../core/src/shell/surface';
import type { ActionName, FlowGraph, ReceiptId, ReceiptSummary, StepId } from '../../core/src/types';
import { prepareSite } from './build-deps';
import type { SiteInputs } from './site-files';

/** A stand-in receipt id: the flow only looks at the status, and no id reaches a plan or a file. */
const SAMPLE_RECEIPT = 'audit-sample' as ReceiptId;

/**
 * The flow state at `step` in which Undo is offered wherever the flow can offer it: every undoable write has succeeded and is behind the visitor
 * (`trail`). That is the largest chrome a screen can have, so it covers every runtime state: Undo also shows on a step BEFORE its write, when the
 * visitor comes back to change an answer (Change keeps the trail, reducer.ts), and on a step off the main chain (a branch). The flow's own rule still
 * refuses Undo on a result or an irreversible step, so those get none. The pin test (audit-chrome-pin.test.ts) holds runtime chrome inside this.
 */
export function stateAt(graph: FlowGraph, step: StepId): FlowState {
  const receipts: Record<string, ReceiptSummary> = {};
  for (const s of graph.steps) {
    if (s.kind === 'write' && s.undo !== undefined) receipts[s.action] = { action: s.action, status: 'succeeded', receiptId: SAMPLE_RECEIPT };
  }
  return { ...initialState(graph), step, trail: graph.steps.map((s) => s.id).filter((id) => id !== step), receipts: receipts as Record<ActionName, ReceiptSummary> };
}

export interface ChromeJob {
  readonly plan: { readonly step: StepId };
  readonly mode: Mode;
  readonly viewport: { readonly width: number; readonly height: number };
}

/** The chrome of a job, as the shell would draw it. Built once per site; the screen counts are kept per mode and viewport height. */
export function chromeSource(site: SiteInputs): (job: ChromeJob) => Chrome {
  const prepared = prepareSite(site);
  const screens = new Map<string, ScreenSource>();
  return (job) => {
    const key = `${job.mode}@${job.viewport.height}`;
    let source = screens.get(key);
    if (source === undefined) {
      source = createScreens(prepared.depsFor(job.viewport));
      screens.set(key, source);
    }
    return chromeFor(prepared.graph, stateAt(prepared.graph, job.plan.step), job.plan.step, job.mode, { counted: true, screens: screenCountOf(source, deriveFor(job.mode)) });
  };
}
