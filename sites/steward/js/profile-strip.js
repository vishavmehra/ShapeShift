// The visitor's control strip on the Steward (T-025, T-032, T-033; flows S-01, S-50, S-52, S-53): Personalise (onboarding by
// preview, or a preset), My settings, Show original and Forget me, in the header slot. The engine's controller keeps the
// visitor's needs profile in this origin's own encrypted store (IndexedDB, AES-GCM, memory-only fallback) and never sends it
// anywhere. What this page does with it is one closed choice, the same one the radios on the home page make: the preset id
// js/prefs.js keeps for this tab and tags onto a request to a listed site (R6). Nothing here calls a model (R2), and no
// string is written here: every word of the strip is the engine's own copy.
//
// Order: the page is plain markup first (the slot is empty). This module loads the same engine bundle the "From <site>" screens
// use (one file, one download), then mounts the strip. If any part fails, the slot stays empty and the page works as it did.
// With `?shapeshift=off` nothing loads here and the slot stays empty (controller/kill-switch.ts).
import { isKilled } from "./kill-switch.js";
import { setNeeds } from "./needs.js";
import { FILES, addStyles } from "./peer-bundle.js";
import { loadSite } from "./site.js";

/**
 * The ShapedSite the controller drives (packages/core/src/controller/types.ts). A mode becomes the radio of the same name
 * pressed for the visitor: home.js saves it, peer-start.js sets the look and draws the "From <site>" screen again, and the
 * status line says what a listed site would be told. So there is one owner of each step and no second copy of the closed list.
 * @param prefs     js/prefs.js createPrefs(...)
 * @param doc       the page
 * @param presets   settings.presets: the closed list; a mode outside it is refused
 */
export function createStewardSite({ prefs, doc, presets }) {
  const choose = (value) => {
    const radio = [...doc.querySelectorAll('input[name="preset"]')].find((r) => r.value === value);
    if (radio === undefined) return void prefs.set(value); // a page without the radios still keeps the choice
    radio.checked = true;
    radio.dispatchEvent(new Event("change", { bubbles: true }));
  };
  return {
    // `needs` (the measured pointing) size the buttons of the Steward's own screens through the engine's deriveFor, on this device only (js/needs.js, R6).
    // They are set first, so the screen the change draws already uses them.
    async show(mode, needs) {
      if (mode === "none" || !presets.includes(mode)) throw new Error("not a preset this site offers");
      setNeeds(needs);
      choose(mode);
    },
    hide() {
      setNeeds({});
      choose("none"); // "tell sites nothing", the safe default
    },
    // The profile's share setting (privacy.md §5): off keeps the look on this page and tells no listed site (request tag, links, window prompt).
    // The stored choice is pressed again so the status line and the "From <site>" screen follow, as they do for any other change.
    share(on) {
      prefs.setShare(on);
      choose(prefs.get());
    },
    focusHeading() {
      doc.querySelector("#peer-screen h1")?.focus();
    },
  };
}

/** A browser setting can refuse storage; the wiper then has nothing to clear there. */
const storageOf = (win, name) => {
  try {
    return win[name] ?? null;
  } catch {
    return null;
  }
};

/**
 * @param doc    the page
 * @param win    its window (storage, location)
 * @param site   what loadSite() builds
 * @param core   the engine bundle (installControlSurface, createWiper, whyReport)
 * @param slot   `#ss-header-slot`
 * @param look   the element "My settings" takes its look from (`#peer-screen`), or null
 * @returns the control surface ({ controller, ready, dispose })
 */
export async function mountProfileStrip({ doc, win, site, core, slot, look = null }) {
  const control = core.installControlSurface({
    doc,
    mount: slot,
    site: createStewardSite({ prefs: site.prefs, doc, presets: site.settings.presets }),
    // The Steward's peer screens are not drawn by the shell, so no screen can be described: the strip has no "Why this screen" button.
    // VERIFY IN SHAPESHIFT-BUNDLE: installControlSurface takes `why` (rebuild with sites:build); an older bundle ignores it and shows the button.
    why: false,
    explain: () => core.whyReport(),
    ...(look === null ? {} : { look }),
    // "Forget me": the saved choice and its share setting in this tab go with the profile, and so do the engine's own tab keys. The profile store deletes itself.
    // The Steward keeps nothing past this tab (T-076), so there is no other storage to clear.
    wipe: core.createWiper({ session: storageOf(win, "sessionStorage"), local: null, clear: [() => site.prefs.reset(), () => setNeeds({})] }),
  });
  await control.ready;
  return control;
}

async function start() {
  const slot = document.querySelector("#ss-header-slot");
  if (!slot || isKilled(location.search)) return;
  try {
    const site = await loadSite();
    const base = new URL("../", import.meta.url);
    // The same URL peer-bundle.js imports, so the browser holds one copy of the engine.
    const [core] = await Promise.all([import(new URL(FILES.bundle, base).href), addStyles(document, new URL(FILES.styles, base).href)]);
    await mountProfileStrip({ doc: document, win: window, site, core, slot, look: document.querySelector("#peer-screen") });
  } catch (error) {
    // The page keeps working without the strip: the radios in "My settings" are the plain way to choose.
    console.warn("The control strip did not start:", error instanceof Error ? error.name : "error");
  }
}

if (typeof window !== "undefined" && typeof document !== "undefined") await start();
