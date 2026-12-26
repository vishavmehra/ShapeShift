import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { Chrome } from '../../core/src/compile/render/chrome';
import { initialState } from '../../core/src/flow/state';
import type { FlowState, StepPhase } from '../../core/src/flow/state';
import { chromeFor } from '../../core/src/shell/chrome';
import { deriveFor } from '../../core/src/shell/modes';
import { screenCountOf } from '../../core/src/shell/screen-progress';
import { createScreens } from '../../core/src/shell/screens';
import type { ActionName, ReceiptId, ReceiptSummary } from '../../core/src/types';
import { chromeSource } from '../src/audit-chrome';
import { MODES } from '../src/config';
import { prepareSite } from '../src/build-deps';
import { loadSite } from '../src/site-files';
import { HOTEL, TAXI } from './helpers';

// F01 R3 (pin): whatever state the flow is in, the chrome the shell draws at runtime (core shell/chrome.ts `chromeFor`) is inside the chrome the build-time
// audit drew (audit-chrome.ts). If a later change to chromeFor, undoOffer or the flow's undo rule lets the runtime show more than the audit saw, this fails.
const VIEW = { width: 390, height: 844 };
const PHASES: readonly StepPhase[] = ['collecting', 'running', 'failed', 'done', 'unknown', 'reconciling', 'still_unknown'];
const STATUSES = ['succeeded', 'unknown', 'not_started', 'error'] as const;

/** The runtime chrome must be inside the audited chrome: Help equal, progress and Undo present at runtime only where the audit drew the same. */
function contained(runtime: Chrome, audited: Chrome): boolean {
  if (runtime.help === true && audited.help !== true) return false;
  if (runtime.progress !== undefined && JSON.stringify(runtime.progress) !== JSON.stringify(audited.progress)) return false;
  if (runtime.undo !== undefined && JSON.stringify(runtime.undo) !== JSON.stringify(audited.undo)) return false;
  return true;
}

describe.each([
  ['hotel', HOTEL],
  ['taxi', TAXI],
])('runtime chrome stays inside the audited chrome (%s)', (_name, dir) => {
  it('for any step, mode, trail, receipts, phase and unresolved action', async () => {
    const site = await loadSite(dir);
    const prepared = prepareSite(site);
    const graph = prepared.graph;
    const audited = chromeSource(site);
    const ids = graph.steps.map((s) => s.id);
    const actions = graph.steps.flatMap((s) => ('action' in s ? [s.action] : []));
    const screens = createScreens(prepared.depsFor(VIEW));
    const state = fc.record({
      step: fc.constantFrom(...ids),
      trail: fc.subarray(ids),
      phase: fc.constantFrom(...PHASES),
      unresolved: fc.constantFrom<string | null>(null, ...actions),
      receipts: fc.array(fc.tuple(fc.constantFrom(...(actions.length > 0 ? actions : ['none'])), fc.constantFrom(...STATUSES)), { maxLength: 6 }),
      mode: fc.constantFrom(...MODES),
      counted: fc.boolean(),
    });
    fc.assert(
      fc.property(state, (s) => {
        const receipts: Record<string, ReceiptSummary> = {};
        for (const [action, status] of s.receipts) receipts[action] = { action: action as ActionName, status, receiptId: 'pin' as ReceiptId };
        const runtimeState: FlowState = { ...initialState(graph), step: s.step, trail: s.trail, phase: s.phase, unresolved: s.unresolved as ActionName | null, receipts: receipts as Record<ActionName, ReceiptSummary> };
        const runtime = chromeFor(graph, runtimeState, s.step, s.mode, { counted: s.counted, screens: screenCountOf(screens, deriveFor(s.mode)) });
        const drawn = audited({ plan: { step: s.step }, mode: s.mode, viewport: VIEW });
        return contained(runtime, drawn);
      }),
      { numRuns: 400, seed: 20270111 },
    );
  });
});

describe('the pin itself', () => {
  it('can fail: an Undo, a progress line or a Help the audit did not draw is caught', () => {
    expect(contained({ help: true, undo: { label: 'action.undo.label' as never, action: 'release_hold' } }, { help: true })).toBe(false);
    expect(contained({ help: true, progress: { n: 2, m: 5 } }, { help: true, progress: { n: 3, m: 5 } })).toBe(false);
    expect(contained({ help: true }, { help: false })).toBe(false);
    expect(contained({ help: true, progress: { n: 2, m: 5 } }, { help: true, progress: { n: 2, m: 5 } })).toBe(true);
  });
});
