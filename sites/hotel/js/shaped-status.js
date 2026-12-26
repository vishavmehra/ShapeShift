// The chooser's own status line (#shaped-status, role="status"). One message at a time, and on a fail-open none of ours:
// the shell writes status.fail_open to its alert region itself, and a second message from the host would be spoken too.
// js/shaped.js owns the DOM; this owns what the line says, so a test can count the messages.

/** @param status  the #shaped-status element @param site  what loadSite() builds */
export function chooserStatus(status, site) {
  const say = (text) => {
    status.textContent = text;
  };
  return {
    starting: () => say(site.t("shaped.status.starting")),
    /** The shell has put the original page back and said so; "Starting..." must not stay behind it. */
    failedOpen: () => say(""),
    unavailable: () => say(site ? site.t("shaped.status.unavailable") : status.dataset.unavailable),
    started: () => say(""),
  };
}
