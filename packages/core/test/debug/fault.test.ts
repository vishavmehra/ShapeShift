import fc from 'fast-check';
import { describe, expect, it, vi } from 'vitest';
import { FAULT_IDS, FAULT_LAYER, faultFetch, parseFault } from '../../src/debug/fault';

const ORIGIN = 'http://localhost:8781';
const ok = (body = '{}'): typeof fetch => vi.fn(async () => new Response(body, { status: 200 })) as unknown as typeof fetch;

describe('parseFault', () => {
  it('reads each of the fifteen names when faults are allowed', () => {
    for (const id of FAULT_IDS) expect(parseFault(`?x=1&ss_fault=${id}`, true)).toBe(id);
    expect(FAULT_IDS).toHaveLength(15);
  });

  it('production: the same link injects nothing (security.md AC-06)', () => {
    for (const id of FAULT_IDS) expect(parseFault(`?ss_fault=${id}`, false)).toBeNull();
  });

  it('property: not allowed means null, whatever the query says', () => {
    fc.assert(fc.property(fc.string(), (search) => parseFault(search, false) === null));
  });

  it('property: allowed, the result is one of the fifteen or null, never another string', () => {
    fc.assert(
      fc.property(fc.string(), fc.string(), (value, noise) => {
        const got = parseFault(`?${noise}=1&ss_fault=${encodeURIComponent(value)}`, true);
        return got === null || (FAULT_IDS as readonly string[]).includes(got);
      }),
    );
  });

  it('a typo, a repeat, a case change or a missing name is ignored (fail closed)', () => {
    for (const search of ['?ss_fault=proxy_dowm', '?ss_fault=PROXY_DOWN', '?ss_fault=', '?', '', '?ss_fault=proxy_down&ss_fault=proxy_429', '?ss_fault=proxy_down%00']) {
      expect(parseFault(search, true), search).toBeNull();
    }
  });

  it('every fault has a layer, and the fetch ones are the five this file builds', () => {
    expect(Object.keys(FAULT_LAYER).sort()).toEqual([...FAULT_IDS].sort());
    expect(FAULT_IDS.filter((id) => FAULT_LAYER[id] === 'fetch').sort()).toEqual(['peer_hang', 'proxy_429', 'proxy_down', 'provider_midstream', 'sig_bad'].sort());
  });
});

describe('faultFetch', () => {
  it('no fault, or a fault of another layer, is the real fetch itself', () => {
    const real = ok();
    expect(faultFetch(null, real, ORIGIN)).toBe(real);
    expect(faultFetch('engine_throw', real, ORIGIN)).toBe(real);
    expect(faultFetch('book_unknown', real, ORIGIN)).toBe(real);
  });

  it('proxy_down answers 503 for the model path only, and never calls the network for it', async () => {
    const real = ok();
    const f = faultFetch('proxy_down', real, ORIGIN);
    expect((await f('/llm/v1/chat/completions', { method: 'POST' })).status).toBe(503);
    expect(real).not.toHaveBeenCalled();
    expect((await f('/index.html')).status).toBe(200);
    expect(real).toHaveBeenCalledTimes(1);
  });

  it('proxy_429 answers 429 with a retry hint', async () => {
    const res = await faultFetch('proxy_429', ok(), ORIGIN)(new URL('/llm/v1/chat/completions', ORIGIN));
    expect(res.status).toBe(429);
    expect(res.headers.get('retry-after')).toBe('1');
  });

  it('provider_midstream gives one chunk and then the stream errors', async () => {
    const res = await faultFetch('provider_midstream', ok(), ORIGIN)('/llm/v1/chat/completions');
    const reader = res.body?.getReader();
    expect((await reader?.read())?.done).toBe(false);
    await expect(reader?.read()).rejects.toThrow(/simulated/);
  });

  it('peer_hang stalls another origin until aborted, and leaves the own origin alone', async () => {
    const real = ok();
    const f = faultFetch('peer_hang', real, ORIGIN);
    expect((await f('/agent-manifest.json')).status).toBe(200);
    const stop = new AbortController();
    const pending = f('http://localhost:8782/agent-manifest.json', { signal: stop.signal });
    let settled = false;
    void pending.then(() => { settled = true; }, () => { settled = true; });
    await new Promise((r) => setTimeout(r, 20));
    expect(settled).toBe(false);
    stop.abort();
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
  });

  it('sig_bad breaks every sig in the records file, keeps their length, and leaves other files', async () => {
    const records = JSON.stringify({ records: [{ planHash: 'a', sig: 'QUJDRA==' }, { planHash: 'b', nested: { sig: 'Zm9v' } }] });
    const f = faultFetch('sig_bad', ok(records), ORIGIN);
    const bad = (await (await f('/attest/records.json')).json()) as { records: { sig?: string; nested?: { sig: string } }[] };
    expect(bad.records[0]?.sig).toBe('AAAAAAAA');
    expect(bad.records[1]?.nested?.sig).toBe('AAAA');
    expect(await (await f('/attest/public-key.json')).text()).toBe(records);
  });
});
