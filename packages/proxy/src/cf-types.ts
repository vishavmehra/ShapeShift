// Minimal local stand-ins for the Cloudflare types the proxy touches. The package has zero
// dependencies (R8); when @cloudflare/workers-types is installed (docs/dependencies.md §5) these
// can be replaced by the real ones.

// VERIFY IN CLOUDFLARE: Durable Object binding surface (idFromName, get, stub.fetch) and the
// state surface (storage.get/put, blockConcurrencyWhile) match these shapes.
export interface DurableObjectStubLike {
  fetch(input: string, init?: RequestInit): Promise<Response>;
}
export interface DurableObjectNamespaceLike {
  idFromName(name: string): unknown;
  get(id: unknown): DurableObjectStubLike;
}
export interface DurableObjectStateLike {
  storage: {
    get<T>(key: string): Promise<T | undefined>;
    put(key: string, value: unknown): Promise<void>;
  };
  blockConcurrencyWhile<T>(fn: () => Promise<T>): Promise<T>;
}

// VERIFY IN CLOUDFLARE: Pages Functions context fields (request, env, waitUntil, next).
export interface PagesContext<E> {
  request: Request;
  env: E;
  waitUntil(p: Promise<unknown>): void;
  next(): Promise<Response>;
}
