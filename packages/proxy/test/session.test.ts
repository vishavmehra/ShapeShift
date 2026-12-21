import { describe, expect, it } from 'vitest';
import { issueSession, readCookie, setCookieHeader, verifySession, withSession } from '../src/session';
import { SECRET, testConfig } from './helpers';

const T = 1_800_000_000_000; // a whole second, so issued-at arithmetic is exact
const DAY_MS = 86_400_000;
const TTL = 86_400;

describe('ss_sid cookie', () => {
  it('round-trips and returns a stable visitor id', async () => {
    const token = await issueSession(SECRET, T);
    const id = await verifySession(token, SECRET, T + 1000, TTL);
    expect(id).toBeTruthy();
    expect(token.startsWith(`${id}.`)).toBe(true);
  });

  it('rejects a forged signature, a tampered id and a wrong secret', async () => {
    const token = await issueSession(SECRET, T);
    const [id, sig] = [token.slice(0, token.lastIndexOf('.')), token.slice(token.lastIndexOf('.') + 1)];
    expect(await verifySession(`${id}.${sig.slice(0, -2)}AA`, SECRET, T, TTL)).toBeNull();
    expect(await verifySession(`X${id}.${sig}`, SECRET, T, TTL)).toBeNull();
    expect(await verifySession(token, `${SECRET}-other`, T, TTL)).toBeNull();
  });

  it('rejects malformed, empty and oversized tokens', async () => {
    for (const bad of [null, '', 'abc', 'a.b', '.', '..', `${'a'.repeat(300)}.${'b'.repeat(40)}`]) {
      expect(await verifySession(bad, SECRET, T, TTL)).toBeNull();
    }
  });

  it('expires after 24 h by the signed timestamp, not by the browser', async () => {
    const token = await issueSession(SECRET, T);
    expect(await verifySession(token, SECRET, T + DAY_MS, TTL)).toBeTruthy();
    expect(await verifySession(token, SECRET, T + DAY_MS + 1500, TTL)).toBeNull();
  });

  it('readCookie finds ss_sid among other cookies', () => {
    expect(readCookie('a=1; ss_sid=tok.en; b=2')).toBe('tok.en');
    expect(readCookie('xss_sid=nope')).toBeNull();
    expect(readCookie(null)).toBeNull();
  });

  it('Set-Cookie carries HttpOnly, Secure, SameSite=Strict, Path=/, Max-Age=86400', () => {
    const h = setCookieHeader('t.k', TTL, true);
    for (const part of ['ss_sid=t.k', 'HttpOnly', 'Secure', 'SameSite=Strict', 'Path=/', 'Max-Age=86400']) {
      expect(h).toContain(part);
    }
    expect(setCookieHeader('t.k', TTL, false)).not.toContain('Secure');
  });
});

describe('withSession (Pages middleware logic)', () => {
  const page = () => new Response('<html></html>', { headers: { 'Content-Type': 'text/html' } });
  const req = (url: string, h: Record<string, string> = { Accept: 'text/html' }) => new Request(url, { headers: h });

  it('issues a cookie on a page load and the cookie verifies', async () => {
    const cfg = testConfig();
    const res = await withSession(req('https://site.test/'), page(), cfg, T);
    const set = res.headers.get('Set-Cookie') ?? '';
    expect(set).toContain('HttpOnly');
    expect(set).toContain('SameSite=Strict');
    const token = readCookie(set.split(';')[0] ?? '');
    expect(await verifySession(token, SECRET, T, TTL)).toBeTruthy();
  });

  it('keeps an existing valid cookie, ignores non-pages and /llm/ routes', async () => {
    const cfg = testConfig();
    const own = await issueSession(SECRET, T);
    const keep = await withSession(req('https://site.test/', { Accept: 'text/html', Cookie: `ss_sid=${own}` }), page(), cfg, T);
    expect(keep.headers.get('Set-Cookie')).toBeNull();
    expect((await withSession(req('https://site.test/a.js', { Accept: '*/*' }), page(), cfg, T)).headers.get('Set-Cookie')).toBeNull();
    expect((await withSession(req('https://site.test/llm/health'), page(), cfg, T)).headers.get('Set-Cookie')).toBeNull();
  });

  it('replaces an expired cookie', async () => {
    const cfg = testConfig();
    const old = await issueSession(SECRET, T);
    const res = await withSession(req('https://site.test/', { Accept: 'text/html', Cookie: `ss_sid=${old}` }), page(), cfg, T + DAY_MS + 5000);
    expect(res.headers.get('Set-Cookie')).toContain('ss_sid=');
  });

  it('drops Secure only on http localhost in local', async () => {
    const local = testConfig();
    expect((await withSession(req('http://localhost:8781/'), page(), local, T)).headers.get('Set-Cookie')).not.toContain('Secure');
    expect((await withSession(req('https://site.test/'), page(), local, T)).headers.get('Set-Cookie')).toContain('Secure');
    const prod = testConfig({ SS_ENV: 'production' });
    expect((await withSession(req('http://localhost:8781/'), page(), prod, T)).headers.get('Set-Cookie')).toContain('Secure');
  });
});
