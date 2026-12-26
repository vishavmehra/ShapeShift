// The `?ss_fault=<id>` test switch (bugs.md §4B, testing.md §7): pure parsing plus a fetch wrapper for the faults
// that live at the network edge. It is off unless the build says so: `allowed` is the generated flag SS_ALLOW_FAULTS
// (env.template.md §10A: true only in a local or preview build, asserted false by the production build), and a
// link that carries the parameter to a production visitor does nothing (security.md AC-06). Nothing here reads a
// URL, a clock, storage or `process.env`; the shell hands in the search string and the flag.

export const FAULT_IDS = [
  'proxy_down', 'proxy_429', 'provider_fail', 'provider_midstream', 'book_unknown', 'book_error', 'peer_hang',
  'audit_fail', 'audit_fail_peer', 'sig_bad', 'idb_down', 'confirm_throw', 'turn_late', 'turn_throw', 'engine_throw',
] as const;
export type FaultId = (typeof FAULT_IDS)[number];

/** Where a fault is applied. `fetch` is this file; the others need the shell (docs: scratchpad/integration/b9/shell-hook.txt). */
export type FaultLayer = 'fetch' | 'proxy' | 'action' | 'shell';
export const FAULT_LAYER: Readonly<Record<FaultId, FaultLayer>> = {
  proxy_down: 'fetch', proxy_429: 'fetch', provider_midstream: 'fetch', peer_hang: 'fetch', sig_bad: 'fetch',
  provider_fail: 'proxy', // the proxy fails over before its first byte; a browser cannot cause that
  book_unknown: 'action', book_error: 'action',
  audit_fail: 'shell', audit_fail_peer: 'shell', idb_down: 'shell', confirm_throw: 'shell', turn_late: 'shell',
  turn_throw: 'shell', engine_throw: 'shell',
};

const isFaultId = (name: string): name is FaultId => (FAULT_IDS as readonly string[]).includes(name); // no Set at load: a production bundle drops the id list with the rest of this file

/**
 * The fault named by `?ss_fault=` in `search`, or null. Null when faults are not allowed, when the parameter is
 * missing or repeated, and when the name is not one of the fifteen (fail closed: a typo injects nothing).
 */
export function parseFault(search: string, allowed: boolean): FaultId | null {
  if (!allowed) return null;
  const all = new URLSearchParams(search).getAll('ss_fault');
  const only = all.length === 1 ? all[0] : undefined;
  return only !== undefined && isFaultId(only) ? only : null;
}

type Fetch = typeof fetch;
const MODEL_PATH = '/llm/';
const pathOf = (input: Parameters<Fetch>[0], base: string): URL => {
  const raw = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
  return new URL(raw, base);
};

/** Replace every `sig` string in a parsed audit-records file with a same-length string no key signed. */
function breakSignatures(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(breakSignatures);
  if (value === null || typeof value !== 'object') return value;
  return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, k === 'sig' && typeof v === 'string' ? 'A'.repeat(v.length) : breakSignatures(v)]));
}

/** One SSE chunk, then the stream errors: a provider that fails after its first byte (no failover, bugs.md §4B). */
function midstream(): Response {
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(new TextEncoder().encode('data: {"choices":[{"delta":{"content":"Part of an answer"}}]}\n\n'));
    },
    pull(controller) {
      controller.error(new TypeError('simulated: the stream broke after the first chunk')); // pull runs only once the first chunk was read
    },
  });
  return new Response(body, { status: 200, headers: { 'content-type': 'text/event-stream' } });
}

/**
 * `real` with the fetch-layer fault applied (any other fault, or null, returns `real` itself). `origin` is the
 * page's own origin: `peer_hang` stalls only requests to another origin, until the caller's AbortSignal fires.
 */
export function faultFetch(fault: FaultId | null, real: Fetch, origin: string): Fetch {
  if (fault === null || FAULT_LAYER[fault] !== 'fetch') return real;
  return async (input, init) => {
    const url = pathOf(input, origin);
    if (fault === 'proxy_down' && url.pathname.startsWith(MODEL_PATH)) return new Response('{"error":"proxy down"}', { status: 503, headers: { 'content-type': 'application/json' } });
    if (fault === 'proxy_429' && url.pathname.startsWith(MODEL_PATH)) return new Response('{"error":"busy"}', { status: 429, headers: { 'content-type': 'application/json', 'retry-after': '1' } });
    if (fault === 'provider_midstream' && url.pathname.startsWith(MODEL_PATH)) return midstream();
    if (fault === 'peer_hang' && url.origin !== origin) {
      const signal = init?.signal;
      return new Promise<Response>((_resolve, reject) => {
        const stop = (): void => reject(new DOMException('aborted', 'AbortError'));
        if (signal?.aborted === true) stop();
        else signal?.addEventListener('abort', stop, { once: true });
      });
    }
    const response = await real(input, init);
    if (fault === 'sig_bad' && url.pathname.endsWith('/attest/records.json') && response.ok) {
      return new Response(JSON.stringify(breakSignatures(await response.json())), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    return response;
  };
}
