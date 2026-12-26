// Is a runtime turn in flight? (B-078). The runtime's own chat box starts turns through engine.streamTurn, which the
// engine's turn port never sees, so the port cannot tell a live turn from a stale one. The runtime's trace bus can: every
// turn is one "run" span, opened and closed there. A write dialog raised with no run open is stale and is declined.
// VERIFY IN RUNTIME: engine.trace (boot()'s `trace`) is an EventTarget that dispatches "event" with detail
// {phase: "start" | "update" | "end" | "note", kind, id}; a turn is kind "run", ended by trace.end or trace.fail (trace.js, engine.js:577-625).

/** @param trace the runtime's trace bus @return {{ inFlight(): boolean, stop(): void }} */
export function trackTurns(trace) {
  const open = new Set();
  const on = (event) => {
    const span = event.detail;
    if (span?.kind !== "run") return;
    if (span.phase === "start") open.add(span.id);
    else if (span.phase === "end") open.delete(span.id);
  };
  trace.addEventListener("event", on);
  return { inFlight: () => open.size > 0, stop: () => trace.removeEventListener("event", on) };
}
