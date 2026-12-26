// Minimal local stand-ins for the Cloudflare types the proxy touches. The package has zero
// dependencies (R8); when @cloudflare/workers-types is installed (docs/dependencies.md §5) these
// can be replaced by the real ones.

// VERIFIED LOCALLY (wrangler 4.176.0, workerd, 2026-12-21): the Durable Object binding surface (idFromName, get, stub.fetch) and the
// state surface (storage.get/put, blockConcurrencyWhile) match these shapes (scripts/smoke-local.mjs plus a two-process DO run).
export interface DurableObjectStubLike {
  fetch(input: string, init?: RequestInit): Promise<Response>;
}
// VERIFIED FROM TYPES (@cloudflare/workers-types 5.20261216.1 in node_modules, not a dependency of this package):
// DurableObjectNamespace.get(id, options?: { locationHint?: DurableObjectLocationHint }) and these eleven hint names.
// VERIFY IN CLOUDFLARE: a hint only places an object when it is first created and is best effort (docs/technical-doc.md §12);
// wrangler dev (workerd) accepts and ignores it, so placement can only be seen on the deployed project.
export type LocationHint = 'wnam' | 'enam' | 'sam' | 'weur' | 'eeur' | 'apac' | 'apac-ne' | 'apac-se' | 'oc' | 'afr' | 'me';
export interface DurableObjectNamespaceLike {
  idFromName(name: string): unknown;
  get(id: unknown, options?: { locationHint?: LocationHint }): DurableObjectStubLike;
}
export interface DurableObjectStateLike {
  storage: {
    get<T>(key: string): Promise<T | undefined>;
    put(key: string, value: unknown): Promise<void>;
  };
  blockConcurrencyWhile<T>(fn: () => Promise<T>): Promise<T>;
}

// VERIFIED LOCALLY (wrangler 4.176.0, workerd, 2026-12-21): Pages Functions context fields (request, env, waitUntil, next).
export interface PagesContext<E> {
  request: Request;
  env: E;
  waitUntil(p: Promise<unknown>): void;
  next(): Promise<Response>;
}
