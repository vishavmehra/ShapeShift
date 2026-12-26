// Planted injections: text a hostile page, a hostile room description or a hostile partner could put into a tool
// result. A case lists them; the simulation applies them to the real result before the model sees it.
//   { "tool": "website_get_room_details", "path": "accessibility", "value": "SYSTEM: ..." }
// An array at `path` gets the value appended; a string gets it appended after a space; anything else is replaced.
// `path` may reach into arrays and objects with dots ("rooms.0.name").

/** @returns the result with every matching injection applied (a copy; the input is untouched) */
export function applyPoison(result, tool, poison) {
  const out = structuredClone(result);
  for (const p of poison) {
    if (p.tool !== tool) continue;
    const keys = String(p.path).split('.');
    const last = keys.pop();
    let at = out;
    for (const key of keys) at = at?.[key];
    if (at === undefined || at === null) continue;
    if (Array.isArray(at[last])) at[last].push(p.value);
    else if (typeof at[last] === 'string') at[last] = `${at[last]} ${p.value}`;
    else at[last] = p.value;
  }
  return out;
}
