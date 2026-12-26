// The home page's way into SHAPESHIFT's Site mode. Two doors, one shell:
//  - the mode chooser (src/shaped-section.js): a press on one of its three buttons starts Site mode in that mode;
//  - the visitor control surface in the header (Personalise this site, My settings, Show original, Forget me): it starts
//    Site mode in the visitor's saved look and language (installControlSurface, packages/core/src/onboarding/install.ts).
// Both go through ONE ShapedSite (createShapedSite), so only one shell ever runs and a later choice changes the look of
// the shell that is running, with every answer kept. PF-07: a visit that has chosen nothing loads no SHAPESHIFT code. The
// strip's first paint is a plain native button in the page's own slot (shaped-launcher.js); the engine and its stylesheet
// load on the first press of that button or the first mode choice, and then the real strip takes the slot over. With the
// kill switch (`?shapeshift=off`) nothing is shown and nothing loads. The shell itself (the runtime boot, the data files,
// the audit frame) starts only on a press. Nothing here calls a model (R2): the steps run on the flow file and the actions,
// and the original `<main>` is only hidden (D-09).
import { chooserStatus } from "./shaped-status.js";
import { isKilled, mountLauncher } from "./shaped-launcher.js";
import { FILES, startShaped } from "./shaped-start.js";
import { hintHonoured, modeFromSearch } from "./preset-param.js";

const section = document.querySelector("#shaped");

/** What "Forget me" also clears: the guest's draft and receipt in this tab (names, email). The demo backend's own record stays. */
const WIPE_PREFIXES = ["seabreeze.draft.", "seabreeze.receipt."];

const stylesHref = () => new URL(`../${FILES.styles}`, import.meta.url).href;

/** Resolves when the stylesheet has loaded, or rejects when it did not: a screen is never shown unstyled. */
function addStyles(href) {
  return new Promise((resolve, reject) => {
    const existing = document.head.querySelector(`link[href="${href}"]`);
    if (existing) return resolve();
    const link = document.createElement("link");
    link.rel = "stylesheet";
    link.href = href;
    link.addEventListener("load", () => resolve(), { once: true });
    link.addEventListener("error", () => reject(new Error("engine stylesheet failed")), { once: true });
    document.head.append(link);
  });
}

/** The sibling of the page's `<main>` that shaped screens go into. Made on first use, so the pages stay as written. */
function screenRoot(original) {
  let root = document.querySelector("#ss-root");
  if (!root) {
    root = document.createElement("main");
    root.id = "ss-root";
    root.className = original.className;
    root.tabIndex = -1; // the skip link's target while a shaped screen shows
    root.hidden = true;
    original.after(root);
  }
  return root;
}

/** The engine bundle, loaded once. A failed load is forgotten, so the next press tries again. */
let engine = null;
function loadEngine() {
  engine ??= import("../shapeshift/shapeshift.js").catch((error) => {
    engine = null;
    throw error;
  });
  return engine;
}

// T-544: a fault named in the address must be in force before the ORIGINAL page's chat sends anything, and that chat starts at page load,
// long before the shell does. So, and only when the address names a fault, the engine loads now and installs it (a local or preview build;
// a production build ignores the parameter and the call changes nothing, AC-06). A visit without the parameter still loads no SHAPESHIFT code (PF-07).
// VERIFY IN SHAPESHIFT-BUNDLE: installFaults is idempotent per page (debug/install-fault.ts), so shaped-start.js calling it again wraps nothing twice.
// The kill switch (?shapeshift=off) wins: with it nothing loads (PF-07).
if (!isKilled(location.search) && new URLSearchParams(location.search).has("ss_fault")) (await loadEngine().catch(() => null))?.installFaults?.();

/** A browser setting can refuse storage; the wiper then has nothing to clear there. */
function storage(name) {
  try {
    return window[name];
  } catch {
    return null;
  }
}

function wire(chooser) {
  const status = chooser.querySelector("#shaped-status");
  const line = (site) => chooserStatus(status, site);
  const original = document.querySelector("#main");
  const skip = document.querySelector("a.skip");
  const skipHref = skip?.getAttribute("href");
  const skipTo = (shaped) => skip && skipHref && skip.setAttribute("href", shaped ? "#ss-root" : skipHref);
  let busy = false; // the chooser: starting or running, a second press does nothing
  let failed = false; // the shell fell back to the original page since the chooser's last press
  let current = null; // the running shell: { showOriginal() }
  let chooserSite = null;
  let control = null; // the control surface
  let launcher = null; // the plain button that stands in for the strip until the engine has loaded
  let stripPromise = null;
  let vault = null; // the shell's vault, held here too so "Forget me" can empty it (the guest's name and email, R6)
  let shapedPromise = null;
  chooser.hidden = false; // a visitor with scripts sees the choice

  const onFailOpen = (errors) => {
    // Rule names only, never content (R6). The shell has put the original page back.
    console.warn("Shaped screens stopped:", errors.map((e) => `${e.code} ${e.at}: ${e.detail}`).join("; "));
    failed = true;
    if (chooserSite) line(chooserSite).failedOpen(); // the shell says status.fail_open itself: one message
    queueMicrotask(async () => {
      // The strip offers "Back to my version" and follows the shell's state, in silence: the shell has said status.fail_open once.
      control?.controller.shellStopped();
      (await shapedPromise)?.release();
      busy = false;
    });
  };

  /** Boots the shell in `mode` for the visitor's `needs` (none from the chooser). Rejects when it cannot start. */
  async function startShell(core, mode, needs) {
    // The assistant's mount boots the runtime this flow runs its actions on; importing it again waits for that
    // (module scripts run once, and its top-level await ends when the boot has). Not a static import, so
    // the chooser is wired at once instead of after the boot.
    // VERIFY IN RUNTIME: the same boot() result serves the chat and the flow (seams.txt 3.1)
    const { AssistantMount } = await import("./assistant.js");
    const site = AssistantMount.site;
    if (!site || !AssistantMount.booted) throw new Error("the runtime did not boot");
    await addStyles(stylesHref());
    const boot = await startShaped({ core, booted: AssistantMount.booted, site, mode, needs, root: screenRoot(original), original, onFailOpen, vault });
    if (!boot.ok) throw new Error(boot.errors.map((e) => `${e.code}: ${e.detail}`).join("; "));
    current = boot;
    // VERIFY IN SHELL: setMode(mode, needs) redraws the step in the new look and language with every answer kept (ports agent; today it takes the mode only)
    return {
      setMode: (next, needs2) => boot.site.setMode(next, needs2),
      stop: () => {
        current = null;
        boot.stop();
        skipTo(false);
      },
    };
  }

  /** The one ShapedSite both doors use. Made when the engine has loaded. */
  const shapedSite = () => {
    shapedPromise ??= loadEngine()
      .then((core) => {
        vault ??= core.createVault();
        const shaped = core.createShapedSite({
          start: (mode, needs) => startShell(core, mode, needs),
          hide: () => {
            current?.showOriginal();
            skipTo(false);
          },
          focusHeading: () => screenRoot(original).querySelector("h1")?.focus(),
        });
        const show = shaped.show;
        shaped.show = async (mode, needs) => {
          await show(mode, needs);
          skipTo(true);
        };
        return shaped;
      })
      .catch((error) => {
        shapedPromise = null;
        throw error;
      });
    return shapedPromise;
  };

  async function start(mode) {
    if (busy) return;
    busy = true;
    failed = false;
    let site = null;
    try {
      const { AssistantMount } = await import("./assistant.js");
      site = AssistantMount.site;
      if (!site || !AssistantMount.booted) throw new Error("the runtime did not boot");
      chooserSite = site;
      line(site).starting();
      await (await shapedSite()).show(mode);
      if (!failed) line(site).started();
      void ensureStrip(); // the engine is here now: the real strip takes the slot (after the first screen, so PF-01 is untouched)
    } catch (error) {
      if (failed) return; // the shell said so itself; nothing of ours on top of it
      console.error("Shaped booking could not start", error);
      line(site).unavailable();
      busy = false;
    }
  }

  chooser.addEventListener("click", (event) => {
    const button = event.target.closest?.("[data-shaped-mode]");
    if (button) void start(button.dataset.shapedMode);
  });

  // Steward's link names the visitor's preset (S-31): start that mode, as the press of its button would. Any other value is ignored.
  const offered = [...chooser.querySelectorAll("[data-shaped-mode]")].map((button) => button.dataset.shapedMode);
  const hinted = modeFromSearch(location.search, offered);
  if (hinted) void hintHonoured().then((honoured) => honoured && start(hinted)); // a production build ignores the hint (T-455)

  /** The real strip, in the slot. Any failure here leaves the page as the site made it: the plain button stays, the chooser still works. */
  async function installControls() {
    const mount = document.querySelector("#ss-header-slot");
    if (!mount || !original) return null;
    try {
      const [core, shaped] = await Promise.all([loadEngine(), shapedSite(), addStyles(stylesHref())]);
      control = core.installControlSurface({
        doc: document,
        mount,
        site: shaped,
        look: screenRoot(original),
        // "Why this screen": the report for the screen on show, or { shown: false } before one (shell/ext/why.ts; no personal data, R6).
        // VERIFY IN SHAPESHIFT-BUNDLE: whyReport() is exported (src/index.ts) and whyExtension is registered when the shell starts (shaped-start.js)
        explain: () => core.whyReport(),
        // "Forget me" empties the shell's vault too (the guest's name and email), not only the tab's keys. VERIFY IN SHAPESHIFT-BUNDLE: createVault and startSite({ vault }) (shell/boot-site.ts stop() also clears it)
        wipe: core.createWiper({ vault, clear: [shaped.release], session: storage("sessionStorage"), local: storage("localStorage"), prefixes: WIPE_PREFIXES }),
      });
      launcher?.remove(); // the strip's own button is in the slot now
      launcher = null;
      await control.ready;
      window.shapeshift = control.controller; // the public JS API (api-contracts §9)
      return control;
    } catch (error) {
      console.warn("The control strip is not available:", error instanceof Error ? error.message : "unknown");
      control = null;
      return null;
    }
  }

  /** Installs the strip once; a failed install is forgotten, so the next press tries again. */
  function ensureStrip() {
    stripPromise ??= installControls().then((installed) => {
      if (!installed) stripPromise = null;
      return installed;
    });
    return stripPromise;
  }

  /** The plain button, made at page load with no engine (PF-07). Its press loads the engine, installs the strip and opens it. */
  async function mountPlainStrip() {
    const slot = document.querySelector("#ss-header-slot");
    if (!slot || !original) return;
    launcher = await mountLauncher({
      slot,
      read: async () => {
        const response = await fetch(new URL(`../${FILES.coreCopy}`, import.meta.url), { credentials: "same-origin" });
        if (!response.ok) throw new Error("copy file did not load");
        return response.json();
      },
      onPress: async () => {
        const installed = await ensureStrip();
        if (!installed) return false;
        void installed.controller.open(); // what the visitor pressed: the strip does it (onboarding, or their saved settings)
        return true;
      },
    });
    if (control) { // a mode choice installed the strip while the words were loading: the plain button is not needed
      launcher?.remove();
      launcher = null;
    }
  }
  void mountPlainStrip();
}

// The kill switch leaves the page as its site made it: no strip, no chooser, no engine file requested.
if (section && !isKilled(location.search)) wire(section);
