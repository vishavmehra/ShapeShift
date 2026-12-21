// Response builders. Errors are text/plain: the runtime shows a publisher-funded router's
// text/plain error body to the visitor (runtime/llm.js:138-141).

// Echoed only for an allowlisted Origin (the caller checks first).
export function corsHeaders(origin: string): Headers {
  return new Headers({
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Credentials': 'true',
    Vary: 'Origin',
  });
}

function base(cors: Headers | null, type: string): Headers {
  const h = new Headers({ 'Content-Type': type, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
  cors?.forEach((v, k) => h.set(k, v));
  return h;
}

export const plain = (status: number, text: string, cors: Headers | null = null): Response =>
  new Response(text, { status, headers: base(cors, 'text/plain; charset=utf-8') });

export const json = (status: number, value: unknown): Response =>
  new Response(JSON.stringify(value), { status, headers: base(null, 'application/json') });

// X-Nsdeploy-LLM-Route is read by the runtime (llm.js:152-154): "mock" makes its trace say
// verifiedReal:false, so a mock answer is never presented as a real model's.
export function sse(body: ReadableStream<Uint8Array>, cors: Headers | null, mock: boolean): Response {
  const h = base(cors, 'text/event-stream; charset=utf-8');
  if (mock) h.set('X-Nsdeploy-LLM-Route', 'mock');
  return new Response(body, { status: 200, headers: h });
}
