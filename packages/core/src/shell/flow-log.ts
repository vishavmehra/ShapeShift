// Tab restore (flow.md F-08, architecture.md §5.1). The FlowStore's accepted events are the whole session and hold no personal value
// (a vault field is a `{ $vault }` pointer; the reducer refuses anything else), so they may sit in the tab's session storage. Core may
// not name browser storage (S1), so the page hands in a `FlowLog`, usually `storageFlowLog(window.sessionStorage, key)`.
// The vault is memory only: after a restore a personal field is answered but has no value, so the visitor is taken back to ask for it.
import { isVaultRef } from '../flow/event-shape';
import { RECONCILE, indexGraph } from '../flow/state';
import { createFlowStore, restoreFlowStore, type FlowStore, type FlowStoreDeps } from '../flow/store';
import type { FlowEvent, FlowGraph } from '../types';

export interface FlowLog {
  /** The saved events, or anything else (a missing key, a damaged value): it is checked, not trusted. */
  load(): unknown;
  save(events: readonly FlowEvent[]): void;
  clear(): void;
}

/** The part of `Storage` this needs; the page passes `window.sessionStorage`. */
export interface KeyStore {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

/** A FlowLog over one key of a key store. Storage that throws (private mode, quota) loses the log, never the visit. */
export function storageFlowLog(store: KeyStore, key: string): FlowLog {
  const quietly = (run: () => void): void => {
    try {
      run();
    } catch {
      /* the log is a convenience */
    }
  };
  return {
    load() {
      try {
        const raw = store.getItem(key);
        return raw === null ? null : (JSON.parse(raw) as unknown);
      } catch {
        return null;
      }
    },
    save: (events) => quietly(() => store.setItem(key, JSON.stringify(events))),
    clear: () => quietly(() => store.removeItem(key)),
  };
}

export interface RestoreCheck {
  /** Names of the actions that only read. A flow that has run anything else is not picked up again. */
  readonly reads: ReadonlySet<string>;
  /** Is the personal value for this vault field in the vault now? */
  hasVault(key: string): boolean;
}

/**
 * The session's store: the saved one when it can be picked up, a new one otherwise (then the log is cleared).
 * ponytail: a flow that has made a hold, a booking or a refused or declined attempt starts again from the top, as a reload always did: the
 * site's own hold runs out and the booking is the site's record; what the shell cannot rebuild is the data those calls returned, and an
 * action that was in flight cannot be told from one that never ran (R3: never run it again). Reads are run again to fill the data (`restored`).
 * `detach` stops saving (the shell stopped); the saved log stays for the next start.
 */
export function openFlowStore(
  graph: FlowGraph,
  deps: FlowStoreDeps | undefined,
  log: FlowLog | undefined,
  check: RestoreCheck,
): { store: FlowStore; restored: boolean; detach(): void } {
  if (log === undefined) return { store: createFlowStore(graph, deps), restored: false, detach: () => undefined };
  const saved = log.load();
  const back = Array.isArray(saved) && saved.length > 0 ? restoreFlowStore(graph, saved, deps) : null;
  const usable = back !== null && atRest(graph, back, check) && askAgain(graph, back, check);
  if (!usable) log.clear();
  const store = usable ? back : createFlowStore(graph, deps);
  const keep = (): void => log.save(store.events());
  keep();
  return { store, restored: usable, detach: store.subscribe(keep) };
}

function atRest(graph: FlowGraph, store: FlowStore, { reads }: RestoreCheck): boolean {
  const s = store.state();
  const kind = indexGraph(graph).byId.get(s.step)?.kind;
  return (
    s.inflight === null && s.goto === null && s.unresolved === null && s.step !== RECONCILE && kind !== undefined && kind !== 'result' &&
    (s.phase === 'collecting' || s.phase === 'failed') && Object.keys(s.receipts).every((action) => reads.has(action))
  );
}

/** Personal answers whose value is gone: go back to the earliest step that asks for one. False when that is not allowed. */
function askAgain(graph: FlowGraph, store: FlowStore, { hasVault }: RestoreCheck): boolean {
  const s = store.state();
  const ix = indexGraph(graph);
  const gone = new Set(Object.entries(s.answers).flatMap(([k, v]) => (isVaultRef(v) && !hasVault(k) ? [ix.fields.get(k)?.step ?? ''] : [])));
  const target = [...s.trail, s.step].find((id) => gone.has(id));
  return target === undefined || target === s.step || store.dispatch({ type: 'StepEntered', stepId: target }).ok;
}
