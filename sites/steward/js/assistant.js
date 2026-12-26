// Mounts the assistant on the home page (skill templates/site.js, shaped for this site).
// It boots the reference runtime in #agent-app, vets every request before the visitor is asked to allow it,
// and leaves the page working when the assistant cannot load. Steward has no action of its own that changes
// anything, so it needs no confirmation dialog: the runtime's own dialog handles a listed site's windows.
// The runtime is imported, never edited. Seams used are marked VERIFY IN RUNTIME.
import { isKilled } from "./kill-switch.js";
import { loadSite } from "./site.js";
import { announceReturn, takeReturn, watchPanel } from "./assistant-panel.js";
import { isListed, isSelf, vetOutgoing } from "./request.js";
import { startStopNotices } from "./stop-notices.js";

export class AssistantMount {
  static site = null;
  /** What the runtime's boot() resolved with ({ engine, trace, actions }), or null. The e2e tests read the trace through it. */
  static booted = null;
  /** What startPeerScreens returned, or null. */
  static peers = null;
  /** What startStopNotices returned (the notices for a stopped request), or null. */
  static notices = null;

  /** Boot the runtime and report the result in the status line. Returns the engine, or null. */
  static async start() {
    const status = document.querySelector("#assistant-status");
    // Read before the runtime boots: it takes a sign-in code out of the address and reloads on Save and start.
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
      // VERIFY IN RUNTIME: boot(rootSelector, {originUrl, sandboxWorkerUrl}) returns {engine} (index.js:22, :114-120)
      const booted = await boot("#agent-app", {
        originUrl: siteBase,
        sandboxWorkerUrl: new URL("runtime/sandbox-worker.js", siteBase).href,
      });
      AssistantMount.booted = booted;
      AssistantMount.markChat();
      // The Steward cannot book (privacy section 10). The runtime's own screen replaces the engine's decline-by-default with
      // a review dialog when it mounts; put the default back, so a write or an irreversible step that a listed site's agent
      // asks for is declined with no dialog and nothing runs. A listed site's own page is where a booking is made.
      // VERIFY IN RUNTIME: engine.js:136 sets onActionConfirm to a function that returns false, and ui.js:625 (mountApp) replaces it with reviewActions
      booted.engine.onActionConfirm = AssistantMount.neverBook;
      // mountApp installs a default onConsent, so ours goes in after boot() resolves (ui.js:968).
      // VERIFY IN RUNTIME: engine.onConsent(info) -> Promise<"allow"|"always"|"decline">, info.requestText is the whole request, and a throw reaches the agent as "Error from tool" (engine.js:129, :185-192; runner.js:267-282)
      AssistantMount.defaultConsent = booted.engine.onConsent;
      booted.engine.onConsent = AssistantMount.consent;
      // B-131: a stopped request is told to the visitor in the page's own words, not only in the runtime's Developer panel.
      const stops = document.querySelector("#assistant-stops");
      if (stops) AssistantMount.notices = startStopNotices({ trace: booted.trace, region: stops, t: (key) => site.t(key) });
      const needsKey = AssistantMount.needsKey(booted.engine);
      status.textContent = site.t(needsKey ? "assistant.status.needsKey" : "assistant.status.ready");
      if (!needsKey) AssistantMount.greet();
      watchPanel(document, sessionStorage);
      if (returned) announceReturn(document, returned, { status, appliedText: site.t("assistant.status.applied"), neededKey: needsKey });
      // The "From <site>" screen and the partner window prompt load after the chat is ready, and never hold it up.
      void AssistantMount.startPeers(booted);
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

  /**
   * Show a listed site's answer in the visitor's chosen form too (js/peer-start.js). The engine loads on its own: if it
   * does not, the chat shows every answer as the runtime always did.
   */
  static async startPeers(booted) {
    // `?shapeshift=off`: no engine file loads on this page, so the chat shows every answer as the runtime always did (PF-07).
    if (isKilled(location.search)) return;
    try {
      // VERIFY IN RUNTIME: setActionWindowPrompt(prompt) is exported by runtime/action-transport.js (not index.js), and a falsy value gives the transport's own dialog back (action-transport.js:62)
      const { setActionWindowPrompt } = await import("../runtime/action-transport.js");
      const { startPeerScreens } = await import("./peer-start.js");
      AssistantMount.peers = await startPeerScreens({ booted, site: AssistantMount.site, setActionWindowPrompt });
    } catch (error) {
      console.error("Answer screens did not start", error);
    }
  }

  /** The Steward cannot book: every confirm it is asked for is declined, whoever asks (B-079, B-114 for actions). */
  static neverBook() {
    return Promise.resolve(false);
  }

  /** True when the chat needs the visitor's key before it can answer (as the runtime's own badge does, ui.js). */
  static needsKey(engine) {
    // VERIFY IN RUNTIME: engine.mockLLM, engine.publisherFundedLLM and engine.byokKey (skill templates/site.js needsKey)
    return !engine.mockLLM && !engine.publisherFundedLLM && (!engine.byokKey || engine.byokKey === "demo");
  }

  /** Replace the runtime's general first chat message with the greeting. */
  static greet() {
    // VERIFY IN RUNTIME: the first bot message is #ns-msgs .ns-msg.bot and the chat input is #ns-input (ui.js)
    const first = document.querySelector("#ns-msgs .ns-msg.bot");
    if (first) first.textContent = AssistantMount.site.t("assistant.greeting");
  }

  /**
   * Ask the visitor, with the runtime's consent card, whether to contact a listed site. Before the card, the
   * request is checked: it must be exactly what directory_desk prepared (the visitor's label, then plain words,
   * short enough to read on the card). A request that is not is refused without a card, and the agent is told why.
   * @throws Error with the site's reason when the request may not be sent.
   */
  static async consent(info) {
    const { site } = AssistantMount;
    if (info?.kind === "network") {
      // B-114: an unlisted origin gets no card. The runtime would show it and refuse only after "Allow" (its allowed_peers check).
      // The Steward's own host is no stranger: a link back to it goes on, so the runtime's cycle check (runner.js, before anything is sent)
      // skips it and the visitor reads "stop.cycle", not "stop.denied". The request is vetted as for any peer.
      // VERIFY IN RUNTIME: a call whose target network is already in the chain is skipped before any fetch or send (runner.js:665, COMPOSITION_CYCLE); tests/e2e/spec6-stops.spec.ts shows it
      if (!isSelf(info.peerOrigin, site.peers.self) && !isListed(info.peerOrigin, site.peers.peers)) {
        AssistantMount.notices?.show("stop.denied");
        throw new Error(site.t("request.refuse.unlisted"));
      }
      const verdict = vetOutgoing(info.requestText ?? "", {
        tag: site.prefs.tag(),
        maxChars: site.settings.maxRequestChars,
      });
      if (!verdict.ok) throw new Error(site.t(`request.refuse.${verdict.code}`, verdict.params));
    }
    // The card is added at once and has no role, so name it and focus its title while it waits.
    const answer = AssistantMount.defaultConsent(info);
    AssistantMount.focusConsentCard();
    const decision = await answer;
    // Answering the card removes its buttons, so focus may fall to the page body.
    AssistantMount.keepFocusInChat();
    return AssistantMount.oneCall(decision);
  }

  /**
   * SEC-17: every contact needs its own yes. The runtime skips this hook for an origin once it has been
   * given "always" (engine.js:187, :190), and with it the request check above and the card, so "always" is
   * never passed on: it is one "allow". Any other answer is the visitor's, unchanged.
   */
  static oneCall(decision) {
    return decision === "always" ? "allow" : decision;
  }

  /**
   * Name the newest consent card after its title, for screen readers. Move focus to that title when focus is
   * in the chat or on the page body, not from the page's own form.
   */
  static focusConsentCard() {
    // VERIFY IN RUNTIME: the card is .ns-consent in #ns-msgs with a .ns-consent-title (ui.js:968-978)
    const cards = document.querySelectorAll("#ns-msgs .ns-consent");
    const card = cards[cards.length - 1];
    // "Always allow" cannot be offered: it would be one "allow" (oneCall), so a button that says otherwise is removed.
    card?.querySelector('[data-d="always"]')?.remove();
    const title = card ? card.querySelector(".ns-consent-title") : null;
    if (!title) return;
    card.setAttribute("role", "group");
    card.setAttribute("aria-label", title.textContent);
    // A visitor typing in the page's own form keeps focus, and their keystrokes.
    const active = document.activeElement;
    if (active && active !== document.body && !active.closest("#agent-app")) return;
    // tabIndex -1 lets the title take focus. Enter cannot activate a title, so a stray Enter answers nothing.
    title.tabIndex = -1;
    title.focus();
  }

  /** Put focus back in the chat input when the card left it on the page body. */
  static keepFocusInChat() {
    if (document.activeElement === document.body || document.activeElement === null) {
      document.querySelector("#ns-input")?.focus();
    }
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
    if (AssistantMount.site) input?.setAttribute("aria-label", AssistantMount.site.t("assistant.input.label"));
    document.querySelector("#ns-send")?.setAttribute("data-agent-check", "send");
  }
}

// Boot only in a browser. Node tests import this file to check the consent check.
if (typeof window !== "undefined") await AssistantMount.start();
