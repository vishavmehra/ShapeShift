// What the listed sites proposed in one turn, collected from the runtime's trace (D-149, scratchpad/cruse-ports-ask.txt).
// The runtime shows a peer's answer in its own chat; this module only listens, so a second screen can show the
// same answer in the visitor's chosen form. It holds the answer in memory for that one screen: it never logs it,
// never puts it in a span or an attribute and never stores it (R6). Pure of the DOM, so Node tests drive it with
// the runtime's real TraceBus.

const isObject = (value) => typeof value === "object" && value !== null && !Array.isArray(value);

/**
 * Calls `onTurn({ id, parts })` when a turn ends, if any listed site proposed a presentation in it.
 * `parts` is every proposal in arrival order: `{ origin, presentation }`, `origin` being a host such as
 * "shapeshift-hotel.pages.dev" (the note's own field). A turn with no proposal calls nothing.
 * Several turns can be open at once: the runtime keeps running a turn the visitor's port let go (it has no cancel), so a
 * note is credited to the turn its span belongs to (its `parent` chain), never to whichever turn started last.
 * @param trace    the TraceBus `boot()` returned
 * @param onTurn   (turn) => void; a throw here is the caller's, so it is caught and does not stop the listener
 * @returns { stop(), dropOpen() } `dropOpen` marks every turn that is open now as abandoned: its answer is never passed on
 */
export function capturePeerTurns(trace, onTurn) {
  const parentOf = new Map(); // span id -> its parent's id, for the spans of turns still open
  const open = new Map(); // run span id -> { id, parts, dropped }
  const rootOf = (id) => {
    for (let hops = 0; id !== null && id !== undefined && hops < 64; hops += 1) {
      if (open.has(id)) return id;
      id = parentOf.get(id);
    }
    return null;
  };
  const handle = (event) => {
    // VERIFY IN RUNTIME: the trace bus 'event' CustomEvent detail is { phase, kind, id, parent, ... }; a turn is the span of kind "run" (engine.js:577) and its id is the result's turnId (engine.js:608); a proposal is a note of kind "presentation_proposal" whose `parent` is a span inside that turn (runner.js:752)
    const e = event?.detail;
    if (!isObject(e)) return;
    if (e.phase === "start") {
      parentOf.set(e.id, e.parent ?? null);
      if (e.kind === "run") open.set(e.id, { id: e.id, parts: [], dropped: false });
    } else if (e.kind === "run" && e.phase === "end") {
      const done = open.get(e.id);
      open.delete(e.id);
      if (open.size === 0) parentOf.clear();
      if (done === undefined || done.dropped || done.parts.length === 0) return;
      try {
        onTurn(done);
      } catch {
        /* the screen is optional; the chat already shows the answer */
      }
    } else if (e.phase === "note" && e.kind === "presentation_proposal" && isObject(e.presentation)) {
      // A note with no known parent (a hand-made one) goes to the only open turn, when there is exactly one.
      const own = open.get(rootOf(e.parent)) ?? (open.size === 1 && !parentOf.has(e.parent) ? [...open.values()][0] : undefined);
      if (own !== undefined && !own.dropped) own.parts.push({ origin: String(e.origin ?? ""), presentation: e.presentation });
    }
  };
  trace.addEventListener("event", handle);
  return {
    stop: () => trace.removeEventListener("event", handle),
    dropOpen: () => {
      for (const turn of open.values()) turn.dropped = true;
    },
  };
}

/** A component's words with its ids left out, so two copies of one answer (a site's own and the same one passed on) compare equal. */
const sameWords = (value) =>
  Array.isArray(value)
    ? value.map(sameWords)
    : isObject(value)
      ? Object.fromEntries(Object.keys(value).sort().filter((key) => key !== "id").map((key) => [key, sameWords(value[key])]))
      : value;

/**
 * The one presentation a turn's proposals make, and the names to show for it. A component that repeats an earlier one
 * word for word is dropped (the runtime does the same for exact duplicates, cruse.js normalizePresentation).
 * @param parts   from capturePeerTurns
 * @param nameOf  (host) => the site's display name, or "" when the host is not one we know
 * @param join    the separator between two names (copy key peer.region.join)
 * @returns { name, hosts, presentation } where `presentation` is { version: 1, components } for the mapper
 */
export function mergeProposals(parts, nameOf, join) {
  const components = [];
  const seen = new Set();
  const hosts = [];
  const names = [];
  for (const { origin, presentation } of parts) {
    // The runtime hands over { version: 1, components }; anything else goes to the mapper as one part it cannot adapt.
    const known = Array.isArray(presentation.components) && (!Object.hasOwn(presentation, "version") || presentation.version === 1);
    for (const component of known ? presentation.components : [presentation]) {
      const key = JSON.stringify(sameWords(component));
      if (!seen.has(key)) components.push(component);
      seen.add(key);
    }
    if (!hosts.includes(origin)) hosts.push(origin);
    const name = nameOf(origin);
    if (name !== "" && !names.includes(name)) names.push(name);
  }
  return { name: names.join(join), hosts, presentation: { version: 1, components } };
}
