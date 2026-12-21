// State shared by the assistant (js/assistant.js) and the actions module (site-actions.js).
// Both import this file by the same URL, so they share one copy.
import { approvalLedger } from "../backend/runtime-actions.js";

/** Approvals given through onActionConfirm, each good for one write call. */
export const ledger = approvalLedger();

/**
 * Asks the visitor about one write call (decisions D-34). It denies until the assistant installs its
 * dialog, so a write never runs unseen if the dialog could not load.
 *
 * `approved` is hand-off 1 of 2 for SHAPESHIFT (decisions D-47, one dialog per write). Pass it as the
 * `onConfirmed` option of attachRuntime: it runs after the visitor accepted SHAPESHIFT's dialog and
 * before the runtime runs the action, so the action's own check finds the approval in the ledger and
 * does not ask again. Without SHAPESHIFT nothing calls it and the site's own dialog asks.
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
 * @return a function that gives the site's own dialog back (call it on pause or forget)
 */
export function handOffTo(ports) {
  if (typeof ports?.confirmWrite !== "function") return () => {};
  const own = gate.askWrite;
  gate.askWrite = ports.confirmWrite;
  return () => {
    gate.askWrite = own;
  };
}
