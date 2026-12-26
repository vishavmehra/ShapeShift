// The plain first paint of the header strip (PF-07): one native button in the page's own slot, made with no engine.
// The engine (shapeshift.js, shapeshift.css) loads only when the visitor presses it or chooses a mode; until then the
// page carries no SHAPESHIFT code. Its words are the core copy keys, read from the data file `shapeshift/en.json`
// (data, not code). On the first press the glue loads the engine and puts the real strip in this slot; this button is
// then removed. Nothing here touches storage, the profile or a model, and nothing is built from a string (R4).

/** The three core copy keys the button needs. */
export const LAUNCHER_KEYS = ["personalise.open", "personalise.loading", "personalise.unavailable"];

/**
 * The kill switch (`?shapeshift=off`, packages/core/src/controller/kill-switch.ts `isKilled`), asked here because the
 * engine must not load to answer it. Same rule: any `shapeshift` parameter that reads "off".
 */
export function isKilled(search) {
  return new URLSearchParams(search).getAll("shapeshift").some((value) => value.trim().toLowerCase() === "off");
}

/** Two animation frames (the engine's own announce delay), or a timer where the page has no frames (a hidden tab, a test). */
function afterFrames(doc) {
  const win = doc.defaultView;
  return (run) => (win?.requestAnimationFrame ? win.requestAnimationFrame(() => win.requestAnimationFrame(run)) : setTimeout(run, 0));
}

/** The page a slot points at (`data-ss-chooser`), as a same-origin address; anything else is not followed (null). */
export function chooserTarget(value, here) {
  if (!value) return null;
  try {
    const target = new URL(value, here);
    return target.origin === new URL(here).origin ? target.href : null;
  } catch {
    return null;
  }
}

/**
 * @param slot     `#ss-header-slot`, empty in the committed page
 * @param read     () => Promise<object>: the core copy file (`shapeshift/en.json`)
 * @param onPress  () => Promise<boolean>: loads the engine and installs the strip; true when the strip has taken the slot over
 * @param doc      the page
 * @param later    (run) => void: runs `run` after the button has been painted; default two animation frames, else a timer
 * @return { button, remove() }, or null when the words could not be read (the slot stays empty; the chooser still works)
 */
export async function mountLauncher({ slot, read, onPress, doc = document, later = afterFrames(doc) }) {
  let file;
  try {
    file = await read();
  } catch {
    return null;
  }
  const [open, loading, unavailable] = LAUNCHER_KEYS.map((key) => file?.[key]?.text);
  if ([open, loading, unavailable].some((text) => typeof text !== "string" || text === "")) return null;
  const button = doc.createElement("button");
  button.type = "button";
  button.className = "btn btn-secondary"; // the site's own button look: the engine's stylesheet is not here yet
  button.textContent = open;
  const note = doc.createElement("span");
  let pressed = false;
  button.addEventListener("click", async () => {
    if (pressed) return; // a second press while it loads does nothing
    pressed = true;
    note.remove();
    button.textContent = loading;
    button.setAttribute("aria-busy", "true");
    const took = await onPress().catch(() => false);
    if (took) return; // the strip is in the slot now and this button has been removed
    button.removeAttribute("aria-busy");
    button.textContent = open;
    note.textContent = unavailable;
    slot.append(note);
    pressed = false;
  });
  // The button goes in first; the slot becomes a polite live region only afterwards, so a reader does not announce the
  // button itself at page load (CLAUDE.md section 12). From then on the "Getting ready" and "not available" lines are
  // heard without moving focus.
  slot.append(button);
  let gone = false;
  later(() => {
    if (!gone) slot.setAttribute("aria-live", "polite");
  });
  return {
    button,
    remove() {
      gone = true;
      button.remove();
      note.remove();
      slot.removeAttribute("aria-live");
    },
  };
}
