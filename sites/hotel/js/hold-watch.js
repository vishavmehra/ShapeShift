// The hold's clock for the details and review pages (WCAG 2.2.1 Timing Adjustable, decision D-83): a warning
// before the hold ends, "More time", and a clear message when it has ended. A page needs #hold-until (tabindex
// -1), #hold-status (role="alert", so the warning and the end are spoken at once), #hold-more and #hold-again
// (a paragraph with the link #hold-again-link), the last two starting hidden (src/pages-book.js holdBlock).
import { $ } from "./ui.js";

/** Hide a control that may hold focus: send focus to `next` first, so it never falls to the body. */
function hide(control, next) {
  if (document.activeElement === control) next.focus();
  control.hidden = true;
}

/**
 * @param site  what js/site.js builds
 * @param held  the draft's hold ({ holdId, expiresAt, ... })
 * @param sync  pageSync(site), which keeps the draft in step with an extension
 */
export function watchHold(site, held, sync) {
  let expiresAt = Date.parse(held.expiresAt);
  const [until, status, more, again, out] = ["until", "status", "more", "again", "again-link"].map((part) => $(`#hold-${part}`));
  const showUntil = () => {
    until.textContent = site.t("step.hold.done", { D1: site.t("time.hotel", { D1: site.fmt.time(expiresAt) }) });
  };
  showUntil();
  let warned = false;
  // The one way a hold ends on this page, whether the clock ran out or More time found it already gone.
  const end = () => {
    clearInterval(timer);
    status.textContent = site.t("hold.ended");
    again.hidden = false;
    hide(more, out); // the way out takes focus from the button that is about to go
  };
  const tick = () => {
    const left = expiresAt - Date.now();
    if (left <= 0) end();
    else if (!warned && left <= site.hotel.holdWarnSeconds * 1000) {
      warned = true; // once: the status is an alert, so a second write would be spoken again
      const minutes = Math.ceil(left / 60000);
      status.textContent = site.tn("hold.warning", minutes, { N1: minutes });
      more.hidden = false;
    }
  };
  const timer = setInterval(tick, 1000);
  tick();
  // A background tab's timers slow down, so the warning or the end could come late: look again on return.
  document.addEventListener("visibilitychange", () => document.visibilityState === "visible" && tick());
  // D-108: this page's own More time button calls extend_hold without a dialog. The visitor's click on a button
  // that says what it does is the consent; the assistant's dialog is for an action the visitor did not click.
  more.addEventListener("click", () => {
    try {
      const extended = site.actions.extend_hold({ holdId: held.holdId });
      sync.afterExtend(held.holdId, extended);
      expiresAt = Date.parse(extended.expiresAt);
    } catch {
      end(); // the hold is gone: the same message, the way out, and no clock left running
      return;
    }
    warned = false; // the new hold warns again
    status.textContent = ""; // so its warning is spoken again
    showUntil();
    until.focus(); // a screen reader reads the new time; the button is hidden next
    more.hidden = true;
  });
}
