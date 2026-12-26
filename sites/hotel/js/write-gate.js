// State shared by the assistant (js/assistant.js) and the actions module (site-actions.js).
// Both import this file by the same URL, so they share one copy.
import { approvalLedger } from "../backend/runtime-actions.js";

/** This page's origin: the only origin an approval counts for (decisions D-76). */
export const pageOrigin = globalThis.location?.origin ?? new URL(import.meta.url).origin;

/** Approvals given in a dialog, each good for one write or irreversible call from this page's origin. */
export const ledger = approvalLedger({ origin: pageOrigin });

/**
 * Asks the visitor about one write call (decisions D-34). It denies, and the chat installs nothing here
 * (D-158: the Concierge has no write tools), so a write never runs from the chat. SHAPESHIFT's handOffTo
 * (below) puts its own dialog in while it is attached.
 *
 * `approved` is hand-off 1 of 2 for SHAPESHIFT (decisions D-47, one dialog per write). Pass it as the
 * `onConfirmed` option of attachRuntime: it runs after the visitor accepted SHAPESHIFT's dialog and
 * before the runtime runs the action, so the action's own check finds the approval in the ledger and
 * does not ask again. Without SHAPESHIFT nothing calls it, and the gate stays closed. Only an item
 * from this page's origin is noted (D-76): the ledger drops the rest.
 */
export const gate = {
  askWrite: async () => false,
  approved(items) {
    ledger.note(items);
  },
};

/**
 * Hand-off 2 of 2: the action's own check now asks through SHAPESHIFT's dialog (a model-tool write is
 * not confirmed by the runtime, runner.js:551-552), so it is still one dialog. Call it once, with what
 * attachRuntime returned. Without `confirmWrite` (SHAPESHIFT has no dialog of its own) nothing changes.
 * @return a function that gives the closed gate back and drops the approvals nobody used (call it on
 *         pause or forget)
 */
export function handOffTo(ports) {
  const hasDialog = typeof ports?.confirmWrite === "function";
  const own = gate.askWrite;
  if (hasDialog) gate.askWrite = ports.confirmWrite;
  return () => {
    if (hasDialog) gate.askWrite = own;
    ledger.clear();
  };
}
