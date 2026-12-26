// Tells the visitor when a request was stopped (B-131, spec 6.7): the site is not on the list, the call budget or a
// repeat visit ended it, the site's network is invalid, or it would call back into the request. The runtime reports
// these only in its Developer panel, in its own English. This listens to the same trace, and for each stop shows one
// notice, once per turn, in a live region, made from a copy key alone: no model text and no text from the peer.
// It reads the trace only, never changes it. A notice holds no site name, request or answer (R6).

const isObject = (value) => typeof value === "object" && value !== null && !Array.isArray(value);

// VERIFY IN RUNTIME: the wording below is the runtime's own (engine.js:258 "... failed validation: ...", engine.js:294
// "Policy: <host> is not in <source>'s allowed_peers; refusing to contact it.", runner.js:665 "... that network is already
// in this request's call chain."). A bump that rewords them goes silent here, and sites/steward/test/stop-notices.test.mjs
// reads the pinned runtime for each of them, so it fails first.
const BY_ERROR = [
  [/failed validation/, "stop.invalid"],
  [/allowed_peers; refusing/, "stop.denied"],
];
const CYCLE_RESULT = /^Skipped .+: that network is already in this request's call chain\./;
/** The tool spans that call another network: a URL ("remote network") or a published link slot ("linked network", runner.js toolKind). */
const NETWORK_CALL = /^(remote|linked) network$/;

/**
 * The copy key for a stop that one trace event reports, or null for any other event.
 * VERIFY IN RUNTIME: the bus 'event' detail is { phase, kind, ... }. A remote call that hits the budget (runner.js:631) or
 * the agent budget (runner.js:704) is a note "composition_limit"; a network already in the chain at discovery is a note
 * "composition_skip" (runner.js:288); a cycle at the call is the tool span's result text (runner.js:665); an invalid or
 * unlisted network ends the "tool" or "remote_fetch" span with status "error" and `error` (runner.js:500, engine.js:475).
 * @param e one trace event (`event.detail`)
 */
export function stopOf(e) {
  if (!isObject(e)) return null;
  if (e.phase === "note") {
    if (e.kind === "composition_limit") return "stop.budget";
    return e.kind === "composition_skip" ? "stop.cycle" : null;
  }
  if (e.phase !== "end" || (e.kind !== "tool" && e.kind !== "remote_fetch")) return null;
  if (e.status === "error") return BY_ERROR.find(([mark]) => mark.test(String(e.error ?? "")))?.[1] ?? null;
  // ponytail: a peer's own answer is the result text of the call to it, so a peer could write this sentence; the only effect is
  // a true-looking cycle notice in our own words. Add a runtime-side marker (an upstream note) if that ever matters.
  return e.kind === "tool" && NETWORK_CALL.test(String(e.toolKind)) && CYCLE_RESULT.test(String(e.resultPreview ?? "")) ? "stop.cycle" : null;
}

/**
 * Show each stop's notice in `region` as the trace reports it, once per turn. A new turn clears the last turn's notices.
 * @param trace   the TraceBus `boot()` returned
 * @param region  the live region element (`#assistant-stops`)
 * @param t       (copyKey) => string, the site's copy
 * @returns { show(key), stop() } `show` is for a stop the site itself refuses, before the runtime sees it
 */
export function startStopNotices({ trace, region, t }) {
  const shown = new Set();
  const show = (key) => {
    if (shown.has(key)) return;
    shown.add(key);
    const notice = region.ownerDocument.createElement("p");
    notice.textContent = t(key);
    region.append(notice);
  };
  const handle = (event) => {
    const e = event?.detail;
    // VERIFY IN RUNTIME: a turn is the span of kind "run" with no parent (engine.js:577); a later turn's start clears this one's notices
    if (isObject(e) && e.phase === "start" && e.kind === "run" && (e.parent ?? null) === null) {
      shown.clear();
      region.replaceChildren();
      return;
    }
    const key = stopOf(e);
    if (key !== null) show(key);
  };
  trace.addEventListener("event", handle);
  return { show, stop: () => trace.removeEventListener("event", handle) };
}
