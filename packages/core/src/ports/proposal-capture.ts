// What the listed sites proposed in one turn, collected from the runtime's trace (D-149, cruse-ports-ask.txt).
// The runtime shows a peer's answer in its own chat; this only listens, so a second screen can show the same answer
// in the visitor's chosen form. PRIVACY (R6): `presentation` holds the peer's words. It is held in memory for that one
// screen and never logged, never put in a span or an attribute, never stored; the spans never see these notes.
// Only ports may touch the trace object (R1); nothing outside the ports imports the runtime.

export interface PeerPart {
  /** The note's own `origin` field, a host such as "shapeshift-hotel.pages.dev". */
  readonly origin: string;
  /** The runtime's normalised `{ version: 1, components }`, as the note carried it. Peer words: render, never log. */
  readonly presentation: Readonly<Record<string, unknown>>;
}

/** One turn that ended with at least one proposal in it: every proposal, in arrival order. */
export interface PeerTurn {
  readonly id: string;
  readonly parts: readonly PeerPart[];
}

/** The part of the runtime's TraceBus the capture uses: an EventTarget whose 'event' detail is the trace record. */
export interface TraceBus {
  addEventListener(type: 'event', listener: (event: Event) => void): void;
  removeEventListener(type: 'event', listener: (event: Event) => void): void;
}

export interface ProposalCapture {
  stop(): void;
  /** Mark every turn open now as abandoned: its answer is never passed on (the port let go of it; the runtime cannot cancel it). */
  dropOpen(): void;
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const MAX_HOPS = 64; // a span chain longer than this is not a turn's: cut it instead of walking for ever

/**
 * Calls `onTurn` when a turn ends, if any listed site proposed a presentation in it. Several turns can be open at
 * once (the runtime keeps running a turn the port let go): a note is credited to the turn its span belongs to (its
 * `parent` chain), never to whichever turn started last. A throw from `onTurn` is the caller's: it does not stop the listener.
 */
export function capturePeerTurns(trace: TraceBus, onTurn: (turn: PeerTurn) => void): ProposalCapture {
  const parentOf = new Map<string, string | null>(); // span id to its parent's id, for the spans of turns still open
  const open = new Map<string, { id: string; parts: PeerPart[]; dropped: boolean }>(); // run span id to its turn
  const rootOf = (start: unknown): string | null => {
    let id = typeof start === 'string' ? start : null;
    for (let hops = 0; id !== null && hops < MAX_HOPS; hops += 1) {
      if (open.has(id)) return id;
      id = parentOf.get(id) ?? null;
    }
    return null;
  };
  const handle = (event: Event): void => {
    // VERIFY IN RUNTIME: the trace bus 'event' CustomEvent detail is { phase, kind, id, parent, ... }; a turn is the span of kind "run" (engine.js:577) and its id is the result's turnId (engine.js:608); a proposal is a note of kind "presentation_proposal" whose `parent` is a span inside that turn (runner.js:752). Proven for the pinned runtime by sites/steward/test/peer-capture.test.mjs with the real TraceBus; no core test uses the real bus yet.
    const e = (event as CustomEvent<unknown>).detail;
    if (!isObject(e)) return;
    const id = typeof e['id'] === 'string' ? e['id'] : null;
    if (e['phase'] === 'start' && id !== null) {
      parentOf.set(id, typeof e['parent'] === 'string' ? e['parent'] : null);
      if (e['kind'] === 'run') open.set(id, { id, parts: [], dropped: false });
    } else if (e['phase'] === 'end' && e['kind'] === 'run' && id !== null) {
      const done = open.get(id);
      open.delete(id);
      if (open.size === 0) parentOf.clear();
      if (done === undefined || done.dropped || done.parts.length === 0) return;
      try {
        onTurn({ id: done.id, parts: done.parts });
      } catch {
        /* the screen is optional; the chat already shows the answer */
      }
    } else if (e['phase'] === 'note' && e['kind'] === 'presentation_proposal' && isObject(e['presentation'])) {
      // A note with no known parent (a hand-made one) goes to the only open turn, when there is exactly one.
      const parent = e['parent'];
      const own = open.get(rootOf(parent) ?? '') ?? (open.size === 1 && !(typeof parent === 'string' && parentOf.has(parent)) ? [...open.values()][0] : undefined);
      if (own !== undefined && !own.dropped) own.parts.push({ origin: String(e['origin'] ?? ''), presentation: e['presentation'] });
    }
  };
  trace.addEventListener('event', handle);
  return {
    stop: () => trace.removeEventListener('event', handle),
    dropOpen: () => {
      for (const turn of open.values()) turn.dropped = true;
    },
  };
}
