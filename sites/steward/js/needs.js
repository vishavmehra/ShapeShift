// The visitor's measured needs (the pointing check) for the Steward's own screens, held in this page's memory and nowhere else (R6).
// profile-strip.js sets them when the controller shows a look; the "From <site>" screen and the window prompt read them to size their
// own buttons through the engine's deriveFor, and for nothing else. They are never stored, never put in a URL, a request, a prompt,
// the window prompt, sly_data or a log: the only thing that leaves this device is the closed preset id, and only when the visitor shares it
// (js/prefs.js). test/profile-strip.test.mjs reads the sources to hold every other module to that.
let held = {};

/** What the visitor's profile measured, or `{}` when nothing was (the preset's own sizes then stand). */
export const currentNeeds = () => held;

/** The controller's `needs` for the look it just showed; anything that is not a plain object is no needs. */
export const setNeeds = (needs) => {
  held = typeof needs === "object" && needs !== null && !Array.isArray(needs) ? needs : {};
};
