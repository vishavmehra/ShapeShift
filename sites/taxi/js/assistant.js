// Mounts the assistant on the home page (skill templates/site.js, shaped for this site).
// It boots the reference runtime in #agent-app, shows the visitor a dialog before any booking or
// cancellation, and leaves the page working when the assistant cannot load.
// The runtime is imported, never edited. Seams used are marked VERIFY IN RUNTIME with the seam's
// source in scratchpad/research/seams.txt.
import { loadSite } from "./site.js";
import { dialogContent, hasDialog, openDialog } from "./assistant-review.js";
import { gate, ledger } from "./write-gate.js";
import { announceReturn, takeReturn, watchPanel } from "./assistant-panel.js";

export class AssistantMount {
  static site = null;
  /** What the runtime's boot() resolved with ({ engine, trace, actions }), for js/shaped.js; null until it has, or if it failed. */
  static booted = null;

  /** Boot the runtime and report the result in the status line. Returns the engine, or null. */
  static async start() {
    const status = document.querySelector("#assistant-status");
    // Read before the runtime boots: it takes a sign-in code out of the address and reloads on Save and start (D-116).
    const returned = takeReturn({
      storage: sessionStorage,
      navigation: performance.getEntriesByType("navigation")[0]?.type,
      search: location.search,
    });
    try {
      const site = await loadSite();
      AssistantMount.site = site;
      const siteBase = new URL("../", import.meta.url).href;
      // Load the runtime here, so a missing or broken runtime is reported too.
      const { boot } = await import("../runtime/index.js");
      // VERIFY IN RUNTIME: boot(rootSelector, {originUrl, sandboxWorkerUrl}) returns {engine} (index.js:22, :114-120; seams.txt 3.1)
      const booted = await boot("#agent-app", {
        originUrl: siteBase,
        sandboxWorkerUrl: new URL("runtime/sandbox-worker.js", siteBase).href,
      });
      AssistantMount.booted = booted;
      AssistantMount.markChat();
      // mountApp installs a default onActionConfirm, so ours goes in after boot() resolves (seams.txt 3.1).
      // VERIFY IN RUNTIME: engine.onActionConfirm(items) -> Promise<boolean>, and a throw reaches the agent as "Error from tool" (engine.js:136; seams.txt 3.6)
      AssistantMount.defaultReview = booted.engine.onActionConfirm;
      booted.engine.onActionConfirm = AssistantMount.review;
      gate.askWrite = AssistantMount.askWrite;
      const needsKey = AssistantMount.needsKey(booted.engine);
      status.textContent = site.t(needsKey ? "assistant.status.needsKey" : "assistant.status.ready");
      if (!needsKey) AssistantMount.greet();
      watchPanel(document, sessionStorage);
      if (returned) announceReturn(document, returned, { status, appliedText: site.t("assistant.status.applied"), neededKey: needsKey });
      return booted.engine;
    } catch (error) {
      // The page must keep working without the assistant.
      status.textContent = AssistantMount.site
        ? AssistantMount.site.t("assistant.status.failed")
        : status.textContent;
      console.error("Assistant startup failed", error);
      return null;
    }
  }

  /** True when the chat needs the visitor's key before it can answer (as the runtime's own badge does, ui.js). */
  static needsKey(engine) {
    // VERIFY IN RUNTIME: engine.mockLLM, engine.publisherFundedLLM and engine.byokKey (skill templates/site.js needsKey)
    return !engine.mockLLM && !engine.publisherFundedLLM && (!engine.byokKey || engine.byokKey === "demo");
  }

  /** Replace the runtime's general first chat message with the greeting. */
  static greet() {
    // VERIFY IN RUNTIME: the first bot message is #ns-msgs .ns-msg.bot and the chat input is #ns-input (ui.js; seen in a browser at 59efd72)
    const first = document.querySelector("#ns-msgs .ns-msg.bot");
    if (first) first.textContent = AssistantMount.site.t("assistant.greeting");
  }

  /**
   * Ask the visitor to confirm actions before they run. This site's bookings and cancellations get this site's dialog; anything else gets the runtime's own.
   * @throws Error with the site's reason when its own check refuses the call, or when a chat form
   *         bundles one of these actions with others.
   */
  static async review(items) {
    const { site } = AssistantMount;
    const pageOrigin = new URL(document.URL).origin;
    const ours = (item) => item.origin === pageOrigin && hasDialog(item.action);
    if (items.length > 1) {
      const bundled = items.find(ours);
      const label = (item) => `assistant.dialog.${item.action}.confirm`;
      if (bundled) throw new Error(site.t("assistant.bundle", { P1: site.t(label(bundled)) }));
    }
    let confirmed = false;
    try {
      if (items.length === 1 && ours(items[0])) {
        const content = dialogContent(site, items[0]);
        // A dialog would offer a button that cannot work. The agent gets the site's reason instead.
        if (content.refusal) throw new Error(content.refusal);
        confirmed = await new Promise(openDialog.bind(null, site, content));
        if (confirmed) ledger.note(items); // so a write that was confirmed here is not asked about again
      } else {
        confirmed = await AssistantMount.defaultReview(items);
      }
    } finally {
      // A No, a refusal or an error leaves no approval behind for the next identical call (S3-7).
      if (!confirmed) ledger.clear();
    }
    AssistantMount.keepFocusInChat();
    return confirmed;
  }

  /** The dialog for a write called as a model tool, which the runtime does not confirm (runner.js:551-552). */
  static async askWrite(item) {
    const content = dialogContent(AssistantMount.site, item);
    if (content.refusal) return false;
    const confirmed = await new Promise(openDialog.bind(null, AssistantMount.site, content));
    AssistantMount.keepFocusInChat();
    return confirmed;
  }

  /**
   * Put focus back in the chat input when the dialog left it anywhere outside the chat. WebKit does
   * not focus a clicked button, so focus can land on <main> instead of the body (e2e finding F1).
   */
  static keepFocusInChat() {
    if (!document.activeElement?.closest?.("#agent-app")) document.querySelector("#ns-input")?.focus();
  }

  /**
   * Patch the runtime's chat from site code (decisions D-74; runtime/ stays untouched): the log announces
   * new messages politely (WCAG 4.1.3), the judges' check finds the input and Send by their marks, and the
   * input has a name of its own (WCAG 4.1.2).
   */
  static markChat() {
    const log = document.querySelector("#ns-msgs");
    log?.setAttribute("role", "log");
    log?.setAttribute("aria-live", "polite");
    const input = document.querySelector("#ns-input");
    input?.setAttribute("data-agent-check", "input");
    // The runtime names the input by its placeholder only (ui.js); the same words as its name are sturdier.
    if (AssistantMount.site) input?.setAttribute("aria-label", AssistantMount.site.t("assistant.input.label"));
    document.querySelector("#ns-send")?.setAttribute("data-agent-check", "send");
  }
}

// Boot only in a browser. Node tests import this file to check the dialog's words.
if (typeof window !== "undefined") await AssistantMount.start();
