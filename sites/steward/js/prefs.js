// The visitor's presentation choice, and the one label it can become.
// The label mirrors packages/core/src/steward/tag.ts (buildTag): "[preset: <family>, <ll-CC>] " with a
// trailing space, or "" when the visitor tells sites nothing. ponytail: replace this with the engine's
// buildTag when Steward loads the engine, so the format has one owner.
// The choice is a closed value (one of settings.presets), kept in sessionStorage for this tab only.
// The profile's "share" setting (the control strip, js/profile-strip.js) is the one other thing kept here: when it is off the
// look stays but nothing is said to a listed site (buildTag(profile, share = false) is "", privacy.md §5). Absent means on.

/** What a peer may receive about the visitor, and nothing else (docs/privacy.md, CLAUDE.md 11.3). */
export const TAG_PATTERN = /^\[preset: (lean|large-simple|one-step), [a-z]{2}-[A-Z]{2}\] $/;

/** @param storage  an object with getItem/setItem (sessionStorage), @param settings data/steward.json */
export function createPrefs(storage, settings) {
  const known = new Set(settings.presets);
  const read = () => {
    try {
      return JSON.parse(storage.getItem(settings.prefsKey) ?? "null");
    } catch {
      return null; // a broken value is the same as no choice
    }
  };
  const get = () => {
    const raw = read();
    return typeof raw?.preset === "string" && known.has(raw.preset) ? raw.preset : "none";
  };
  const shared = () => read()?.share !== false;
  const keep = (preset, share) => storage.setItem(settings.prefsKey, JSON.stringify(share ? { preset } : { preset, share: false }));
  const label = (preset) => (preset === "none" || !shared() ? "" : `[preset: ${preset}, ${settings.locale}]`);
  return {
    get,
    /** Store a choice. An id outside the closed list is ignored. Returns the stored id. */
    set(preset) {
      if (known.has(preset)) keep(preset, shared());
      return get();
    },
    /** Whether a listed site may be told the choice (default: yes). Off keeps the look and tells nobody. */
    shared,
    /** Turn telling listed sites on or off, keeping the choice. Returns whether it is on. */
    setShare(on) {
      keep(get(), on !== false);
      return shared();
    },
    /** Forget me: back to "tell sites nothing" with sharing at its default. The key stays as { preset: "none" }, which names no look. */
    reset() {
      keep("none", true);
    },
    /** The label without its trailing space, for showing to the visitor. "" when nothing is shared. */
    label: () => label(get()),
    /** The prefix of an outgoing request: the label and one space, or "". */
    tag: () => (label(get()) === "" ? "" : `${label(get())} `),
  };
}
