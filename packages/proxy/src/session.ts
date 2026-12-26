// ss_sid cookie: `<id>.<hmac>` where id = `<random>~<issued-at base36 seconds>`, plus `~t` for a test session.
// docs/api-contracts.md §8.3 shows `<random>.<hmac>`; the issued-at rides inside the signed id so
// the server can enforce the 24 h lifetime itself (Max-Age alone is only a browser hint).
//
// Test session (docs/user-testing.md §3.1, §7E, §7P; T-356, T-708): a page opened with `?ss_session=Pn` gets a cookie whose signed id ends in `~t`.
// The proxy then holds that visitor to a separate, lower daily pool (config.ts TEST_SESSION_CAP, limiter-core.ts). The marker can only LOWER what a
// visitor may use, so a link that carries it costs its follower something and gives nobody anything. The participant label (Pn) is checked and
// dropped: it is not stored, hashed, logged or sent anywhere (no tracking). Nothing about the visitor, the profile or assistive technology is read.
// The grammar is the same as packages/core/src/debug/session-banner.ts (test/test-session.test.ts keeps the two equal).
import type { Config } from './config-parse';
import { COOKIE_NAME } from './config';
import { b64u, hmac, hmacOk } from './crypto';

const MAX_TOKEN_CHARS = 200;
const RANDOM_BYTES = 16;
export const TEST_SESSION_PARAM = 'ss_session';
const PARTICIPANT = /^P[0-9]+$/;
const TEST_MARK = '~t';

/** True when the page address asks for a test session: exactly one `ss_session`, shaped `P` and a number. Anything else is a normal visit. */
export function isTestSessionUrl(url: URL): boolean {
  const all = url.searchParams.getAll(TEST_SESSION_PARAM);
  return all.length === 1 && PARTICIPANT.test(all[0] ?? '');
}

/** True for a signed id that verifySession returned for a test session. */
export const isTestSid = (id: string): boolean => id.endsWith(TEST_MARK);

export async function issueSession(secret: string, nowMs: number, test = false): Promise<string> {
  const id = `${b64u(crypto.getRandomValues(new Uint8Array(RANDOM_BYTES)))}~${Math.floor(nowMs / 1000).toString(36)}${test ? TEST_MARK : ''}`;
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
  const issued = /~([0-9a-z]+)(?:~t)?$/.exec(id)?.[1];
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
  req: Request, cfg: Pick<Config, 'sidSecret' | 'sidTtlS' | 'env'>, nowMs: number, test = false,
): Promise<string> {
  const secure = !(cfg.env === 'local' && new URL(req.url).protocol === 'http:');
  return setCookieHeader(await issueSession(cfg.sidSecret, nowMs, test), cfg.sidTtlS, secure);
}

// Page responses only (GET, text/html, outside /llm/): add a cookie when the request has no valid one.
// VERIFIED LOCALLY (wrangler 4.176.0, workerd, 2026-12-21): a Response returned by next() has immutable headers, so it is copied first.
export async function withSession(
  req: Request, res: Response, cfg: Pick<Config, 'sidSecret' | 'sidTtlS' | 'env'>, nowMs: number,
): Promise<Response> {
  const url = new URL(req.url);
  const wantsPage = req.method === 'GET' && (req.headers.get('Accept') ?? '').includes('text/html');
  if (!wantsPage || url.pathname.startsWith('/llm/')) return res;
  // A visitor with a valid cookie keeps it, except that a link asking for a test session turns a normal cookie into a test one.
  const test = isTestSessionUrl(url);
  const sid = await verifySession(readCookie(req.headers.get('Cookie')), cfg.sidSecret, nowMs, cfg.sidTtlS);
  if (sid && (!test || isTestSid(sid))) return res;
  const out = new Response(res.body, res);
  out.headers.append('Set-Cookie', await newSessionCookie(req, cfg, nowMs, test));
  // A shared cache must never hand one visitor's ss_sid to another (review 13, #15). `no-cache` makes the
  // browser revalidate, which is also how an expired cookie gets replaced.
  // VERIFY IN CLOUDFLARE: Set-Cookie plus Cache-Control: private keeps the response out of the edge cache.
  out.headers.set('Cache-Control', 'private, no-cache');
  out.headers.append('Vary', 'Cookie');
  return out;
}
