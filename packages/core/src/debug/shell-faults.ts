// The shell-layer `?ss_fault=<id>` faults (bugs.md 4B, scratchpad/integration/b9/shell-hook.txt section 2): one small wrapper per seam, each an identity
// unless the page named that fault. `installFaults` (install-fault.ts) says which one is on; this file only acts on the five that live inside the engine:
//   audit_fail, audit_fail_peer   the live audit finds a violation (the sandbox port's `runAxe`; a site's own screens, or a peer's in the Steward)
//   idb_down                      the profile database is unusable (the store's `Backend` rejects every call: the store goes to memory)
//   confirm_throw                 the SHAPESHIFT confirm presenter throws (the port shows the runtime's own dialog instead)
//   turn_throw                    `engine.streamTurn` throws (the turn port reports `failed` and frees its lock)
//   turn_late                     the stream says nothing until the turn is let go, then answers (the port drops it by generation)
// `engine_throw` stays in the site glue (it throws inside `surface.show`), the fetch-layer faults are in fault.ts, the action-layer ones in the site's action wrapper.
// Production: every wrapper starts with the build flag read the closed way, so a production bundle (`__SS_ALLOW_FAULTS__` false) keeps an identity function
// and none of the words below (test/debug/shell-faults.test.ts bundles the real entry to prove it). Each wrapper reads the flag and the fault when it is CALLED, never at load.
// Faults reach the engine only through its own seams (a port's presenter, a stream, a backend, the sandbox port): nothing of the runtime is patched (R1).
// R6: no value, answer or profile is read or logged; the late stream carries no text.
import type { AxeResultsLike } from '../audit/axe-runner';
import type { SandboxPort } from '../audit/sandbox';
import type { RuntimeTurnStream } from '../ports/runtime-engine';
import type { Backend } from '../profile/idb';
import type { ConfirmPresenter } from '../types/presenter';
import { activeFault } from './install-fault';

declare const __SS_ALLOW_FAULTS__: boolean | undefined;

/** Which screens a sandbox audits: the site's own (`audit_fail`), or a peer's in the Steward (`audit_fail_peer`). */
export type AuditScope = 'site' | 'peer';

const VIOLATION: AxeResultsLike = { violations: [{ id: 'color-contrast' }], incomplete: [], passes: [] };

/** `sandbox` with `runAxe` answering one violation, when the page named the audit fault of `scope`. The same object, changed in place (as the glue does for its own logging). */
export function faultSandbox<S extends Pick<SandboxPort, 'runAxe'>>(sandbox: S, scope: AuditScope): S {
  if (!(typeof __SS_ALLOW_FAULTS__ === 'boolean' && __SS_ALLOW_FAULTS__)) return sandbox;
  if (activeFault() !== (scope === 'site' ? 'audit_fail' : 'audit_fail_peer')) return sandbox;
  sandbox.runAxe = () => Promise.resolve(VIOLATION);
  return sandbox;
}

/** `backend` with every call rejected, when the page named `idb_down`. `null` (no database at all) stays null. */
export function faultBackend(backend: Backend | null): Backend | null {
  if (!(typeof __SS_ALLOW_FAULTS__ === 'boolean' && __SS_ALLOW_FAULTS__)) return backend;
  if (backend === null || activeFault() !== 'idb_down') return backend;
  const down = (): Promise<never> => Promise.reject(new Error('simulated: IndexedDB is down'));
  return { read: down, write: down, destroy: down };
}

/** `presenter` that rejects, when the page named `confirm_throw`: the confirm port then shows the runtime's own dialog. */
export function faultConfirm(presenter: ConfirmPresenter): ConfirmPresenter {
  if (!(typeof __SS_ALLOW_FAULTS__ === 'boolean' && __SS_ALLOW_FAULTS__)) return presenter;
  if (activeFault() !== 'confirm_throw') return presenter;
  return () => Promise.reject(new Error('simulated: the dialog presenter threw'));
}

/** A stream with nothing to say until it is cancelled; then one output event and a completion, both too late to count. */
function lateStream(): RuntimeTurnStream {
  let release: () => void = () => undefined;
  const cancelled = new Promise<void>((resolve) => {
    release = resolve;
  });
  return {
    steer: () => false,
    cancel: () => release(),
    async *[Symbol.asyncIterator]() {
      await cancelled;
      yield { type: 'agent.output.delta' };
      yield { type: 'turn.completed' };
    },
  };
}

/**
 * What `engine.streamTurn(...)` is asked for: `open` itself, or, when the page named `turn_throw`, a throw before any turn starts, or, for `turn_late`, a stream
 * that answers only after the turn was let go. Under a turn fault `open` is NOT called, so no model is asked and nothing enters the runtime's history.
 */
export function faultTurn(open: () => RuntimeTurnStream): RuntimeTurnStream {
  if (!(typeof __SS_ALLOW_FAULTS__ === 'boolean' && __SS_ALLOW_FAULTS__)) return open();
  const fault = activeFault();
  if (fault === 'turn_throw') throw new Error('simulated: streamTurn threw');
  return fault === 'turn_late' ? lateStream() : open();
}
