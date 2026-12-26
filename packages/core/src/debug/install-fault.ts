// Puts the fetch-layer `?ss_fault=<id>` fault on the page's own fetch (scratchpad/integration/b9/shell-hook.txt section 2). Off unless the
// BUILD allows it: `__SS_ALLOW_FAULTS__` is true only in local and preview builds, a production build folds the whole branch away, and a
// build that does not define it (a test, a tool) allows nothing (security.md AC-06). A link with the parameter does nothing to a real visitor.
// The faults at the action, shell and proxy layers are applied where those layers are (the site's action wrapper, the glue); this file only says which one is on.
import { faultFetch, FAULT_LAYER, parseFault, type FaultId } from './fault';

declare const __SS_ALLOW_FAULTS__: boolean | undefined;

/** What the installer needs of the page: its address and its fetch. */
export interface FaultHost {
  readonly location: { readonly search: string; readonly origin: string };
  fetch: typeof fetch;
}

let active: FaultId | null = null;
/** Hosts whose fetch is already wrapped: the page-load call and the shell's own call must not wrap it twice (T-544). */
const wrapped = new WeakSet<object>();

/** The fault in force on this page (from `installFaults`), or null. The glue reads it for a shell-layer fault. */
export const activeFault = (): FaultId | null => active;

/**
 * Call at page start, before anything is fetched (the site glue does so on page load when the address names a fault, so the original page's chat is reached,
 * and the shell calls it again on start: a second call on the same host wraps nothing). Wraps `host.fetch` for a fetch-layer fault and returns the fault in force.
 * VERIFY IN RUNTIME: the runtime reads `globalThis.fetch` at call time (llm.js, action transport), not a reference taken at boot; if it took one, the model faults only reach calls made after this.
 */
export function installFaults(host: FaultHost = globalThis, allowed: boolean = typeof __SS_ALLOW_FAULTS__ === 'boolean' && __SS_ALLOW_FAULTS__): FaultId | null {
  // A build that says no (the define is false: every production build) never reaches `apply`, so the bundler drops it with fault.ts and its words
  // (test/debug/fault-fold.test.ts). It must be one conditional EXPRESSION on the define: the bundler counts the uses inside a dead `if` branch or after
  // an early `return` as uses, and keeps what they name. A build that defines nothing (a test, a tool) goes on and honours `allowed`, as before.
  return typeof __SS_ALLOW_FAULTS__ === 'boolean' && !__SS_ALLOW_FAULTS__ ? ((active = null), null) : apply(host, allowed);
}

function apply(host: FaultHost, allowed: boolean): FaultId | null {
  active = parseFault(host.location.search, allowed);
  if (active !== null && FAULT_LAYER[active] === 'fetch' && !wrapped.has(host)) {
    host.fetch = faultFetch(active, host.fetch.bind(host), host.location.origin);
    wrapped.add(host);
  }
  return active;
}
