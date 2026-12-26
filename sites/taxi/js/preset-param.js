// A visitor arriving from Steward carries their preset family as `?ss_preset=` (flow S-31, packages/core/src/ports/window-port.ts).
// It is a hint about presentation only: exactly one value, and only one of the modes this page offers, else it is ignored.
// The page's own buttons are the list of valid modes, so this file names none of them.
export const PRESET_PARAM = "ss_preset";

/** The mode `search` asks for, or null. `modes` are the modes the page offers. */
export function modeFromSearch(search, modes) {
  const values = new URLSearchParams(search).getAll(PRESET_PARAM);
  return values.length === 1 && modes.includes(values[0]) ? values[0] : null;
}

// T-455 (decision NEW-36, security AC-07): the hint is honoured only in a local or preview build, never in a production one.
// The build records its environment in shapeshift/build-info.json (tools/build-core.mjs). A production build, a missing file
// or anything unreadable ignores the hint, so a crafted link cannot pick a visitor's presentation on the live site.
export const HINT_BUILDS = ["local", "preview"];

const readBuildInfo = async () => {
  const response = await fetch(new URL("../shapeshift/build-info.json", import.meta.url), { credentials: "same-origin" });
  return response.ok ? response.json() : null;
};

/** Whether this build honours the hint. `read` gives the parsed build-info.json. Any failure is no, and it never throws. */
export async function hintHonoured(read = readBuildInfo) {
  try {
    return HINT_BUILDS.includes((await read())?.env);
  } catch {
    return false;
  }
}
