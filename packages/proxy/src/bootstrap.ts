// POST /llm/v1/session (D-141): the session cookie for an origin whose pages the Pages middleware does not serve.
// A Pages-hosted site gets ss_sid on its first page response (session.ts withSession). A page served by a relay origin (the
// Next.js listing site on Vercel) never passes through that middleware, so the same cookie, minted by the same code, is also
// handed out here. It travels back through the relay like any /llm/v1 response; with no Domain attribute the browser stores
// it for the host it talked to, which is exactly where its chat calls will go. No limiter, no provider: it costs one HMAC.
import type { Config } from './config-parse';
import { COPY } from './copy';
import { corsHeaders, plain } from './respond';
import { newSessionCookie, readCookie, verifySession } from './session';

export async function handleBootstrap(request: Request, cfg: Config, nowMs: number): Promise<Response> {
  const origin = request.headers.get('Origin'); // sent on every same-origin POST
  if (origin === null || !cfg.origins.has(origin)) return plain(403, COPY.origin);
  const h = corsHeaders(origin);
  h.set('Cache-Control', 'no-store');
  h.set('X-Content-Type-Options', 'nosniff');
  h.append('Vary', 'Cookie');
  // A visitor with a valid cookie keeps it. Anything else (none, forged, expired) is replaced, like withSession does for pages.
  if (!(await verifySession(readCookie(request.headers.get('Cookie')), cfg.sidSecret, nowMs, cfg.sidTtlS))) {
    h.append('Set-Cookie', await newSessionCookie(request, cfg, nowMs));
  }
  return new Response(null, { status: 204, headers: h });
}
