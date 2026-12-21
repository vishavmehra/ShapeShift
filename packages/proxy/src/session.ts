// ss_sid cookie: `<id>.<hmac>` where id = `<random>~<issued-at base36 seconds>`.
// docs/api-contracts.md §8.3 shows `<random>.<hmac>`; the issued-at rides inside the signed id so
// the server can enforce the 24 h lifetime itself (Max-Age alone is only a browser hint).
import type { Config } from './config-parse';
import { COOKIE_NAME } from './config';
import { b64u, hmac, hmacOk } from './crypto';

const MAX_TOKEN_CHARS = 200;
const RANDOM_BYTES = 16;

export async function issueSession(secret: string, nowMs: number): Promise<string> {
  const id = `${b64u(crypto.getRandomValues(new Uint8Array(RANDOM_BYTES)))}~${Math.floor(nowMs / 1000).toString(36)}`;
  return `${id}.${await hmac(secret, id)}`;
}

// Returns the signed id (stable per visitor) or null for missing, forged, malformed or expired.
export async function verifySession(
  token: string | null, secret: string, nowMs: number, ttlS: number,
): Promise<string | null> {
  if (!token || token.length > MAX_TOKEN_CHARS) return null;
  const dot = token.lastIndexOf('.');
  if (dot < 1) return null;
  const id = token.slice(0, dot);
  if (!(await hmacOk(secret, id, token.slice(dot + 1)))) return null;
  const issued = /~([0-9a-z]+)$/.exec(id)?.[1];
  const iat = issued ? parseInt(issued, 36) : NaN;
  // Only "too old" is rejected: the HMAC already stops a forged future time, and isolates' clocks differ a little.
  return Number.isFinite(iat) && nowMs / 1000 - iat <= ttlS ? id : null;
}

export function readCookie(header: string | null, name = COOKIE_NAME): string | null {
  for (const part of (header ?? '').split(';')) {
    const eq = part.indexOf('=');
    if (eq > 0 && part.slice(0, eq).trim() === name) return part.slice(eq + 1).trim();
  }
  return null;
}

// env.template.md §10A: Secure is off only on http localhost.
export function setCookieHeader(token: string, ttlS: number, secure: boolean): string {
  return `${COOKIE_NAME}=${token}; HttpOnly; ${secure ? 'Secure; ' : ''}SameSite=Strict; Path=/; Max-Age=${ttlS}`;
}

// The Set-Cookie value for a visitor with no valid session. One place, used for pages (withSession) and the relay bootstrap.
export async function newSessionCookie(
  req: Request, cfg: Pick<Config, 'sidSecret' | 'sidTtlS' | 'env'>, nowMs: number,
): Promise<string> {
  const secure = !(cfg.env === 'local' && new URL(req.url).protocol === 'http:');
  return setCookieHeader(await issueSession(cfg.sidSecret, nowMs), cfg.sidTtlS, secure);
}

// Page responses only (GET, text/html, outside /llm/): add a cookie when the request has no valid one.
// VERIFIED LOCALLY (wrangler 4.176.0, workerd, 2026-12-21): a Response returned by next() has immutable headers, so it is copied first.
export async function withSession(
  req: Request, res: Response, cfg: Pick<Config, 'sidSecret' | 'sidTtlS' | 'env'>, nowMs: number,
): Promise<Response> {
  const url = new URL(req.url);
  const wantsPage = req.method === 'GET' && (req.headers.get('Accept') ?? '').includes('text/html');
  if (!wantsPage || url.pathname.startsWith('/llm/')) return res;
  if (await verifySession(readCookie(req.headers.get('Cookie')), cfg.sidSecret, nowMs, cfg.sidTtlS)) return res;
  const out = new Response(res.body, res);
  out.headers.append('Set-Cookie', await newSessionCookie(req, cfg, nowMs));
  // A shared cache must never hand one visitor's ss_sid to another (review 13, #15). `no-cache` makes the
  // browser revalidate, which is also how an expired cookie gets replaced.
  // VERIFY IN CLOUDFLARE: Set-Cookie plus Cache-Control: private keeps the response out of the edge cache.
  out.headers.set('Cache-Control', 'private, no-cache');
  out.headers.append('Vary', 'Cookie');
  return out;
}
