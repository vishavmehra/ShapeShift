// D-141: a relay in front of the proxy (a Vercel rewrite or a small server-side hop) hides the visitor's address behind its own
// egress IP. The proxy may take the client IP from the relay only when the request proves it came from the relay, with a shared
// secret in a header. No secret, a wrong one, or no SS_RELAY_SECRET at all: the forwarded IP is ignored and the connecting IP
// (CF-Connecting-IP) is used, exactly as before. One limiter, one cap and one breaker then serve every origin.
import { describe, expect, it, vi } from 'vitest';
import { RELAY_HEADERS } from '../src/config';
import { handleChat } from '../src/handler';
import { makeLog } from '../src/log';
import { clientIp } from '../src/relay';
import { chatRequest, okProvider, rig, statusProvider, testConfig } from './helpers';

const SECRET = 'relay-secret-0123456789-0123456789-abcdef-RELAYMARK';
const EGRESS = '203.0.113.50'; // the relay's own address, what CF-Connecting-IP shows
const CLIENT_A = '198.51.100.9';
const CLIENT_B = '198.51.100.10';
const ENV = { SS_RELAY_SECRET: SECRET };
const via = (secret: string | null, forwarded: string | null) => {
  const h: Record<string, string> = {};
  if (secret !== null) h[RELAY_HEADERS.secret] = secret;
  if (forwarded !== null) h[RELAY_HEADERS.ip] = forwarded;
  return h;
};
const req = (headers: Record<string, string>, egress = EGRESS) =>
  new Request('https://site.test/llm/v1/chat/completions', { method: 'POST', headers: { 'CF-Connecting-IP': egress, ...headers } });

describe('clientIp: which address does the limiter key on', () => {
  const cfg = testConfig(ENV);

  it('correct secret: the forwarded address', async () => {
    expect(await clientIp(req(via(SECRET, CLIENT_A)), cfg)).toBe(CLIENT_A);
  });

  it('wrong secret: the forwarded address is ignored', async () => {
    for (const wrong of ['wrong', SECRET + 'x', SECRET.slice(0, -1), SECRET.toUpperCase(), SECRET.replace('r', 'R')]) {
      expect(await clientIp(req(via(wrong, CLIENT_A)), cfg), wrong).toBe(EGRESS);
    }
  });

  it('missing or empty secret header: the forwarded address is ignored', async () => {
    expect(await clientIp(req(via(null, CLIENT_A)), cfg)).toBe(EGRESS);
    expect(await clientIp(req(via('', CLIENT_A)), cfg)).toBe(EGRESS);
  });

  it('SS_RELAY_SECRET unset or empty: the feature is off, whatever the headers say', async () => {
    for (const env of [{}, { SS_RELAY_SECRET: '' }]) {
      const off = testConfig(env);
      expect(off.relaySecret).toBeNull();
      expect(await clientIp(req(via(SECRET, CLIENT_A)), off)).toBe(EGRESS);
      expect(await clientIp(req(via('', CLIENT_A)), off)).toBe(EGRESS);
      expect(await clientIp(req(via(null, CLIENT_A)), off)).toBe(EGRESS);
    }
  });

  it('a trusted relay that sends nothing usable falls back to the connecting address, never to an attacker-chosen one', async () => {
    for (const bad of [null, '', 'not-an-ip', `${CLIENT_A}, ${CLIENT_B}`, '999.1.1.1']) {
      expect(await clientIp(req(via(SECRET, bad)), cfg), String(bad)).toBe(EGRESS);
    }
  });

  it('a forwarded IPv6 address is keyed on its /64 like any other; no connecting address at all still works', async () => {
    expect(await clientIp(req(via(SECRET, '2001:db8:1:2:aaaa:bbbb:cccc:dddd')), cfg)).toBe('v6:2001:0db8:0001:0002');
    const noConn = new Request('https://site.test/x', { method: 'POST' });
    expect(await clientIp(noConn, cfg)).toBe('unknown');
  });
});

// The limiter keys on the resulting address. The per-IP limit is made 1 per minute so a second request from the same key trips it;
// every request gets a fresh visitor cookie, so only the IP key can be what trips.
describe('the per-IP limiter follows the address clientIp chose', () => {
  const tight = { SS_PER_VISITOR_MIN: '1', SS_PER_IP_MULT: '1', ...ENV };
  const go = async (r: ReturnType<typeof rig>, headers: Record<string, string>, ip = EGRESS) =>
    handleChat(await chatRequest(r.clock, undefined, { ip, headers }), r.deps);

  it('correct secret: two visitors behind one relay address are separate when their forwarded addresses differ', async () => {
    const r = rig({ nebius: okProvider().call }, tight);
    expect((await go(r, via(SECRET, CLIENT_A))).status).toBe(200);
    expect((await go(r, via(SECRET, CLIENT_B))).status).toBe(200);
  });

  it('correct secret: the same forwarded address is one client even when the relay egresses from different addresses', async () => {
    const r = rig({ nebius: okProvider().call }, tight);
    expect((await go(r, via(SECRET, CLIENT_A), '203.0.113.1')).status).toBe(200);
    const second = await go(r, via(SECRET, CLIENT_A), '203.0.113.2');
    expect(second.status).toBe(429);
    expect(r.logs.at(-1)).toMatchObject({ status: 429, reason: 'ip' });
  });

  it.each([
    ['wrong secret', via('nope', CLIENT_A), via('nope', CLIENT_B), tight],
    ['missing secret', via(null, CLIENT_A), via(null, CLIENT_B), tight],
    ['SS_RELAY_SECRET unset', via(SECRET, CLIENT_A), via(SECRET, CLIENT_B), { SS_PER_VISITOR_MIN: '1', SS_PER_IP_MULT: '1' }],
  ])('%s: different forwarded addresses do not help; both requests share the connecting address and the second is limited', async (_n, h1, h2, env) => {
    const r = rig({ nebius: okProvider().call }, env);
    expect((await go(r, h1)).status).toBe(200);
    expect((await go(r, h2)).status).toBe(429);
    expect(r.logs.at(-1)).toMatchObject({ reason: 'ip' });
  });
});

describe('the relay secret and the forwarded address never come back out', () => {
  const FWD = '198.51.100.77';
  const leaks = [SECRET, 'RELAYMARK', FWD];
  const everything = async (res: Response) => `${await res.text()}\n${JSON.stringify([...res.headers])}`;

  it('no error body, response header or log line contains either, for every kind of refusal', async () => {
    const lines: string[] = [];
    const spies = (['log', 'info', 'warn', 'error', 'debug'] as const).map((m) =>
      vi.spyOn(console, m).mockImplementation((...a: unknown[]) => void lines.push(`${m}:${a.join(' ')}`)));
    const seen: string[] = [];
    try {
      const r = rig({ nebius: statusProvider(500).call }, { SS_PER_VISITOR_MIN: '1', SS_PER_IP_MULT: '1', ...ENV });
      r.deps.log = makeLog();
      const h = via(SECRET, FWD);
      const sent: Request[] = [
        await chatRequest(r.clock, undefined, { origin: null, headers: h }), // 403 origin
        await chatRequest(r.clock, undefined, { cookie: null, headers: h }), // 401 cookie
        await chatRequest(r.clock, undefined, { raw: '{bad json', headers: h }), // 400
        await chatRequest(r.clock, undefined, { raw: 'x'.repeat(r.deps.cfg.maxBodyBytes + 1), headers: h }), // 413
        await chatRequest(r.clock, undefined, { headers: h }), // 503 (provider fails)
        await chatRequest(r.clock, undefined, { headers: h }), // 429 (the forwarded address is used up)
        await chatRequest(r.clock, undefined, { headers: via('wrong-' + SECRET, FWD) }), // wrong secret, own refusal
      ];
      const statuses: number[] = [];
      for (const q of sent) {
        const res = await handleChat(q, r.deps);
        statuses.push(res.status);
        seen.push(await everything(res));
      }
      expect(statuses.slice(0, 6)).toEqual([403, 401, 400, 413, 503, 429]);
      seen.push(JSON.stringify(r.logs), JSON.stringify(r.core.snapshot()));
    } finally {
      spies.forEach((s) => s.mockRestore());
    }
    const all = `${seen.join('\n')}\n${lines.join('\n')}`;
    for (const leak of leaks) expect(all, leak).not.toContain(leak);
    expect(lines.length).toBeGreaterThan(0); // the real logger did run
  });

  it('a header that merely looks like a secret is just ignored: it is not read, echoed or forwarded to a provider', async () => {
    const r = rig({ nebius: okProvider('fine').call }, ENV);
    const res = await handleChat(await chatRequest(r.clock, undefined, { headers: { 'X-Secret-Token': SECRET, Authorization: `Bearer ${SECRET}` } }), r.deps);
    expect(res.status).toBe(200);
    expect(await everything(res)).not.toContain('RELAYMARK');
  });
});
