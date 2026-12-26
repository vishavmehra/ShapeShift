// installFaults: fetch-layer faults only when the build allows them; a production-style call (not allowed) changes nothing (AC-06).
import { describe, expect, it, vi } from 'vitest';
import { activeFault, installFaults, type FaultHost } from '../../src/debug/install-fault';

const host = (search: string): FaultHost & { real: ReturnType<typeof vi.fn> } => {
  const real = vi.fn(async () => new Response('ok'));
  return { location: { search, origin: 'https://site.test' }, fetch: real as unknown as typeof fetch, real };
};

describe('installFaults', () => {
  it('a build that does not allow faults changes nothing, whatever the address says', () => {
    const h = host('?ss_fault=proxy_down');
    const before = h.fetch;
    expect(installFaults(h, false)).toBeNull();
    expect(h.fetch).toBe(before);
    expect(activeFault()).toBeNull();
  });

  it('with faults allowed, a fetch-layer fault answers the model path and leaves other requests alone', async () => {
    const h = host('?ss_fault=proxy_down');
    expect(installFaults(h, true)).toBe('proxy_down');
    expect(activeFault()).toBe('proxy_down');
    expect((await h.fetch('/llm/v1/chat')).status).toBe(503);
    expect(h.real).not.toHaveBeenCalled();
    expect(await (await h.fetch('/shapeshift-flows.json')).text()).toBe('ok');
  });

  it('a second call on the same page wraps nothing again (the page-load call, then the shell\'s own)', async () => {
    const h = host('?ss_fault=proxy_down');
    expect(installFaults(h, true)).toBe('proxy_down');
    const once = h.fetch;
    expect(installFaults(h, true)).toBe('proxy_down');
    expect(h.fetch).toBe(once);
    expect((await h.fetch('/llm/v1/chat')).status).toBe(503);
  });

  it('a shell-layer fault is reported but leaves fetch alone; no parameter, a typo or two of them inject nothing', () => {
    const shell = host('?ss_fault=engine_throw');
    const before = shell.fetch;
    expect(installFaults(shell, true)).toBe('engine_throw');
    expect(shell.fetch).toBe(before);
    for (const search of ['', '?ss_fault=nope', '?ss_fault=proxy_down&ss_fault=proxy_429']) {
      const h = host(search);
      const was = h.fetch;
      expect(installFaults(h, true)).toBeNull();
      expect(h.fetch).toBe(was);
    }
  });
});
