// D-107: one total first-byte budget for the whole provider chain. Without it three hanging providers keep a visitor
// waiting about 3 x SS_FIRST_BYTE_MS, past Stage 1's 60 s answer cutoff. Fake timers drive both the per-entry timer and the clock.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PROPOSED, RANGES } from '../src/config';
import { handleChat } from '../src/handler';
import type { Deps } from '../src/handler';
import { chatRequest, fake, hangingProvider, okProvider, rig } from './helpers';
import type { Rig } from './helpers';

const MAP = JSON.stringify({
  'ss-concierge': {
    provider: 'gemini', model: 'g-1', max_tokens: 600, temperature: 0.3,
    fallback: [{ provider: 'workers-ai', model: 'w-1' }, { provider: 'nebius', model: 'n-1' }],
  },
});

// A rig whose handler clock is the fake Date, so latency and the budget follow the advanced timers.
function timed(providers: Parameters<typeof rig>[0], env: Parameters<typeof rig>[1] = {}): { r: Rig; deps: Deps } {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
  const r = rig(providers, { SS_ALIAS_MAP: MAP, ...env });
  vi.setSystemTime(r.clock.t);
  return { r, deps: { ...r.deps, now: () => Date.now() } };
}

// setImmediate is not faked here (only setTimeout, clearTimeout, Date are): real crypto (cookie check, hashing) finishes before the first provider call.
declare const setImmediate: (cb: () => void) => unknown; // Node global; this package has no Node types
const tick = () => new Promise<void>((res) => setImmediate(res));
async function until(cond: () => boolean): Promise<void> {
  for (let i = 0; i < 500 && !cond(); i++) await tick();
}
const start = async (r: Rig, deps: Deps, first: { seen: unknown[] }) => {
  const p = handleChat(await chatRequest(r.clock), deps);
  const box: { res: Response | null } = { res: null };
  void p.then((x) => { box.res = x; });
  await until(() => first.seen.length > 0); // the first attempt, and its timer, exist from here on
  return box;
};
const advance = async (ms: number) => {
  await vi.advanceTimersByTimeAsync(ms);
  for (let i = 0; i < 20; i++) await tick(); // let the handler's promise chain finish
};

afterEach(() => vi.useRealTimers());

describe('D-107 total first-byte budget', () => {
  it('config: proposed 45 s, range keeps it under the 60 s cutoff', () => {
    expect(PROPOSED.totalFirstByteMs).toBe(45_000);
    expect(RANGES.totalFirstByteMs[1]).toBeLessThan(60_000);
    expect(PROPOSED.totalFirstByteMs).toBeGreaterThan(PROPOSED.firstByteMs); // room for a second entry
  });

  it('three hanging providers: one 503 at the budget, not 3 x the per-entry timer', async () => {
    const a = hangingProvider(), b = hangingProvider(), c = hangingProvider();
    const { r, deps } = timed({ gemini: a.call, 'workers-ai': b.call, nebius: c.call });
    const box = await start(r, deps, a);
    await advance(PROPOSED.totalFirstByteMs - 1);
    expect(box.res).toBeNull(); // not answered early
    await advance(1);
    expect(box.res?.status).toBe(503);
    expect(a.seen).toHaveLength(1);
    expect(b.seen).toHaveLength(1); // got only the 15 s that were left
    expect(c.seen).toHaveLength(0); // never tried
    expect(r.logs.at(-1)).toMatchObject({ status: 503, reason: 'providers', attempts: 2, latencyMs: PROPOSED.totalFirstByteMs });
  });

  it('the answer is the same safe 503 text as any other provider failure', async () => {
    const a = hangingProvider();
    const { r, deps } = timed({ gemini: a.call, 'workers-ai': hangingProvider().call, nebius: hangingProvider().call });
    const box = await start(r, deps, a);
    await advance(PROPOSED.totalFirstByteMs);
    const text = (await box.res?.text()) ?? '';
    expect(box.res?.status).toBe(503);
    expect(text).not.toMatch(/gemini|workers|nebius|budget|timeout/i);
  });

  it('a slow failure that ignores the abort still ends the chain: elapsed >= budget means no next entry', async () => {
    const slow500 = fake(() => new Promise<Response>((res) => setTimeout(() => res(new Response('no', { status: 500 })), 20_000)));
    const b = okProvider('B');
    const { r, deps } = timed({ gemini: slow500.call, 'workers-ai': b.call, nebius: okProvider('C').call }, { SS_TOTAL_FIRST_BYTE_MS: '10000' });
    const box = await start(r, deps, slow500);
    await advance(20_000);
    expect(box.res?.status).toBe(503);
    expect(b.seen).toHaveLength(0);
    expect(r.logs.at(-1)).toMatchObject({ reason: 'providers', attempts: 1, providerStatus: 500 });
    expect(r.core.snapshot().starts['workers-ai'] ?? []).toHaveLength(0); // no provider start was spent on the next entry
  });

  it('a queue wait that uses up the budget hands the slot back and calls no provider', async () => {
    const a = okProvider('A');
    const { r, deps } = timed({ gemini: a.call });
    const slots: string[] = [], released: string[] = [];
    const limiter = {
      ...deps.limiter,
      slot: async (p: string) => {
        slots.push(p);
        await new Promise((res) => setTimeout(res, PROPOSED.totalFirstByteMs + 1_000)); // waited longer than the whole budget
        return 'ok' as const;
      },
      release: async (p: string) => { released.push(p); },
    };
    const box = await start(r, { ...deps, limiter }, { seen: slots });
    await advance(PROPOSED.totalFirstByteMs + 1_000);
    expect(box.res?.status).toBe(503);
    expect(a.seen).toHaveLength(0);
    expect(released).toEqual(['gemini']);
    expect(r.logs.at(-1)).toMatchObject({ reason: 'providers', attempts: 0 });
  });

  it('inside the budget failover still works: silent primary at 30 s, the fallback answers', async () => {
    const a = hangingProvider(), b = okProvider('B');
    const { r, deps } = timed({ gemini: a.call, 'workers-ai': b.call });
    const box = await start(r, deps, a);
    await advance(PROPOSED.firstByteMs);
    expect(box.res?.status).toBe(200);
    expect(await box.res?.text()).toContain('B');
    expect(b.seen).toHaveLength(1);
  });

  it('a budget smaller than the per-entry timer caps the first attempt too', async () => {
    const a = hangingProvider(), b = okProvider('B');
    const { r, deps } = timed({ gemini: a.call, 'workers-ai': b.call }, { SS_TOTAL_FIRST_BYTE_MS: '5000' });
    const box = await start(r, deps, a);
    await advance(5_000);
    expect(box.res?.status).toBe(503);
    expect(a.seen).toHaveLength(1);
    expect(b.seen).toHaveLength(0);
  });
});
