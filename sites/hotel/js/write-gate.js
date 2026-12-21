// State shared by the assistant (js/assistant.js) and the actions module (site-actions.js).
// Both import this file by the same URL, so they share one copy.
import { approvalLedger } from "../backend/runtime-actions.js";

/** Approvals given through onActionConfirm, each good for one write call. */
export const ledger = approvalLedger();

/**
 * Asks the visitor about one write call (decisions D-34). It denies until the assistant installs its
 * dialog, so a write never runs unseen if the dialog could not load.
 */
export const gate = { askWrite: async () => false };
