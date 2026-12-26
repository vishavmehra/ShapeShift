// READY TO APPLY to the listing repo (D-141). Copy to app/api/llm/v1/[...path]/route.ts. Not part of the SHAPESHIFT build.
//
// The relay between a Vercel-hosted page and the model proxy, so the browser still calls its own origin at /llm/v1:
//   browser -> /llm/v1/<route>   (next.config.js rewrite to /api/llm/v1/<route>, see deploy/listing/apply.txt, step 2)
//           -> this handler, on Vercel's server
//           -> https://<SS_PROXY_ORIGIN>/llm/v1/<route>   with two extra request headers (packages/proxy/src/config.ts RELAY_HEADERS):
//                x-ss-relay-secret   SS_RELAY_SECRET, proof that this relay may vouch for an address
//                x-ss-client-ip      the one client address Vercel reports, which the proxy keys its per-IP limit on
// The proxy trusts x-ss-client-ip only when x-ss-relay-secret matches its own SS_RELAY_SECRET, and it ignores X-Forwarded-For.
// A pure vercel.json rewrite cannot do this: it cannot put a per-request client address into a custom header.
//
// The secret never reaches the browser: it is read from process.env on the server (never a NEXT_PUBLIC_ name, never in
// next.config.js `env`), no client code imports this file, it is only ever put on the outgoing request, and no response header
// whose name starts with x-ss- is passed back. Nothing is logged (R6: no content, no addresses, no cookies).
//
// What is forwarded: Content-Type, Accept, Origin and ONLY the ss_sid cookie. The listing's own cookies (its sign-in session)
// never leave Vercel. A client-sent x-ss-* header is never copied (the headers are built from an allowlist) and is deleted
// again below, so the proxy only ever sees this relay's own values.
//
// VERIFY IN VERCEL: x-real-ip (else x-vercel-forwarded-for, else the first x-forwarded-for entry) is the client address and a
//   client cannot set it; `maxDuration` is honoured on the plan in use (the proxy may take up to 45 s to the first byte, D-107);
//   the response streams without buffering.
// VERIFY IN BROWSER: the Origin header and Set-Cookie survive the relay and the internal rewrite, and the SameSite=Strict ss_sid
//   cookie works on first load in Chromium, Firefox and WebKit. Unproven until the first preview deploy.
// VERIFY IN NEXT: the installed Next version accepts `params` as an object (13, 14) or a promise (15); both are handled.

// Visitor-facing text: the runtime shows a text/plain error body to the visitor (runtime/llm.js:138-141). It mirrors
// packages/proxy/src/copy.ts so the visitor sees the same words whichever hop failed.
const COPY = {
  unavailable: 'Questions are unavailable right now; you can still book',
  tooLarge: 'That question is too long.',
  notFound: 'Not found',
} as const;

const RELAY = { secret: 'x-ss-relay-secret', ip: 'x-ss-client-ip' } as const; // packages/proxy/src/config.ts RELAY_HEADERS
const SESSION_COOKIE = 'ss_sid'; // packages/proxy/src/session.ts COOKIE_NAME
const ROUTES = ['chat/completions', 'session'] as const; // the only two proxy routes a browser may reach
const FORWARD = ['content-type', 'accept', 'origin'] as const;
// The proxy's own body cap is SS_MAX_BODY_KB (default 64, at most 128); nothing larger is worth forwarding.
const MAX_BODY_BYTES = 128 * 1024;
// fetch() has already decoded the body, so the encoding and length of the proxy's answer no longer describe it.
const HOP_BY_HOP = new Set(['content-length', 'content-encoding', 'transfer-encoding', 'connection', 'keep-alive']);

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

type Ctx = { params: { path?: string[] } | Promise<{ path?: string[] }> };

const plain = (status: number, text: string): Response =>
  new Response(text, { status, headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' } });

// The proxy's origin from SS_PROXY_ORIGIN (a server-only variable). https only in production.
function proxyOrigin(raw: string | undefined): string | null {
  try {
    const u = new URL(raw ?? '');
    return u.protocol === 'https:' || process.env.NODE_ENV !== 'production' ? u.origin : null;
  } catch {
    return null;
  }
}

function sessionCookie(header: string | null): string | null {
  for (const part of (header ?? '').split(';')) {
    const at = part.indexOf('=');
    if (at > 0 && part.slice(0, at).trim() === SESSION_COOKIE) return part.slice(at + 1).trim();
  }
  return null;
}

// One address from the platform's own headers. Only characters of an IPv4 or IPv6 address pass; the proxy parses it again.
function clientAddress(h: Headers): string | null {
  const ip = (h.get('x-real-ip') ?? h.get('x-vercel-forwarded-for') ?? h.get('x-forwarded-for')?.split(',')[0] ?? '').trim();
  return /^[0-9a-fA-F:.]{2,45}$/.test(ip) ? ip : null;
}

export async function POST(request: Request, ctx: Ctx): Promise<Response> {
  const { path } = await ctx.params;
  const route = ROUTES.find((r) => r === (path ?? []).join('/'));
  if (!route) return plain(404, COPY.notFound);

  const secret = process.env.SS_RELAY_SECRET ?? '';
  const origin = proxyOrigin(process.env.SS_PROXY_ORIGIN);
  if (secret === '' || !origin) return plain(503, COPY.unavailable); // not configured: fail closed, name nothing

  const body = await request.arrayBuffer();
  if (body.byteLength > MAX_BODY_BYTES) return plain(413, COPY.tooLarge);

  const headers = new Headers();
  for (const name of FORWARD) {
    const value = request.headers.get(name);
    if (value !== null) headers.set(name, value);
  }
  const sid = sessionCookie(request.headers.get('cookie'));
  if (sid) headers.set('cookie', `${SESSION_COOKIE}=${sid}`);
  headers.delete(RELAY.secret); // a client's copies, if any survived, are gone before the relay's own are set
  headers.delete(RELAY.ip);
  headers.set(RELAY.secret, secret);
  const ip = clientAddress(request.headers);
  if (ip) headers.set(RELAY.ip, ip);

  let up: Response;
  try {
    up = await fetch(`${origin}/llm/v1/${route}`, { method: 'POST', headers, body, redirect: 'manual', cache: 'no-store', signal: request.signal });
  } catch {
    return plain(502, COPY.unavailable);
  }
  if (up.status >= 300 && up.status < 400) return plain(502, COPY.unavailable); // the proxy never redirects; do not pass a Location on

  const out = new Headers();
  up.headers.forEach((value, name) => {
    if (!HOP_BY_HOP.has(name) && !name.startsWith('x-ss-')) out.append(name, value); // Set-Cookie arrives one entry at a time
  });
  return new Response(up.body, { status: up.status, headers: out });
}
