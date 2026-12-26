// S-11: an Undo that succeeded takes a write back, so the screen on show is out of date (it still says "held until" and offers Undo and More time).
// The reducer returns the visitor to the last step before the write; on a page that holds several steps (lean's room page) that is a step the page
// already shows or has no page of its own, so "the step changed" cannot be what tells the shell to draw again. This is: the receipt of an undo action
// that succeeded. Not when the flow stays on the write step: that is "release, then hold again" inside one dialog (D-91), and the hold follows at once.
import type { FlowState, GraphIndex } from '../flow/state';
import type { FlowEvent } from '../types';

export const undoSucceeded = (ix: Pick<GraphIndex, 'undoFor'>, state: Pick<FlowState, 'step'>, event: FlowEvent): boolean =>
  event.type === 'ReceiptReceived' && event.receipts.some((r) => r.status === 'succeeded' && ix.undoFor.has(r.action) && ix.undoFor.get(r.action) !== state.step);
