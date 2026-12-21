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

// Waiting in these tests uses REAL time, never a fixed number of loop turns: the handler's first await is real crypto (cookie
// check, hashing) whose duration depends on the machine, so a CI runner can need far longer than a local one. The fake timers cover
// setTimeout, clearTimeout and Date only; the real setTimeout is captured here, before any fake is installed.
const realSetTimeout = globalThis.setTimeout;
const REAL_WAIT_MS = 10_000; // generous upper bound for a wait that normally takes a few ms
const realTick = (ms = 1) => new Promise<void>((res) => realSetTimeout(res, ms));
async function until(what: string, cond: () => boolean): Promise<void> {
  const deadline = performance.now() + REAL_WAIT_MS;
  while (!cond()) {
    if (performance.now() > deadline) throw new Error(`timed out waiting for ${what}`);
    await realTick();
  }
}
const start = async (r: Rig, deps: Deps, first: { seen: unknown[] }) => {
  const p = handleChat(await chatRequest(r.clock), deps);
  const box: { res: Response | null } = { res: null };
  void p.then((x) => { box.res = x; });
  await until('the first attempt to start', () => first.seen.length > 0); // from here its timer exists
  return box;
};
// Move the fake clock, then let already-settled promise chains run. This does NOT wait for the answer.
const advance = async (ms: number) => {
  await vi.advanceTimersByTimeAsync(ms);
  await realTick(5);
};
// The answer itself: wait for it instead of hoping one flush was enough.
const answered = async (box: { res: Response | null }): Promise<Response> => {
  await until('the handler to answer', () => box.res !== null);
  return box.res as Response;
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
    expect((await answered(box)).status).toBe(503);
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
    expect((await answered(box)).status).toBe(503);
    const text = (await box.res?.text()) ?? '';
    expect(text).not.toMatch(/gemini|workers|nebius|budget|timeout/i);
  });

  it('a slow failure that ignores the abort still ends the chain: elapsed >= budget means no next entry', async () => {
    const slow500 = fake(() => new Promise<Response>((res) => setTimeout(() => res(new Response('no', { status: 500 })), 20_000)));
    const b = okProvider('B');
    const { r, deps } = timed({ gemini: slow500.call, 'workers-ai': b.call, nebius: okProvider('C').call }, { SS_TOTAL_FIRST_BYTE_MS: '10000' });
    const box = await start(r, deps, slow500);
    await advance(20_000);
    expect((await answered(box)).status).toBe(503);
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
    expect((await answered(box)).status).toBe(503);
    expect(a.seen).toHaveLength(0);
    expect(released).toEqual(['gemini']);
    expect(r.logs.at(-1)).toMatchObject({ reason: 'providers', attempts: 0 });
  });

  // The CI failure (99f9e8d): a loaded runner needs much longer than a laptop for the cookie check and hashing before the first
  // provider call, so a harness that gave up after a fixed number of loop turns advanced the fake clock too early.
  it('is not timing dependent: slow real crypto before the first attempt changes nothing', async () => {
    const slow = <A extends unknown[], T>(real: (...a: A) => Promise<T>) => async (...a: A): Promise<T> => {
      await realTick(40);
      return real(...a);
    };
    const realVerify = crypto.subtle.verify.bind(crypto.subtle); // taken BEFORE spying, or the mock would call itself
    const realDigest = crypto.subtle.digest.bind(crypto.subtle);
    vi.spyOn(crypto.subtle, 'verify').mockImplementation(slow(realVerify) as typeof crypto.subtle.verify);
    vi.spyOn(crypto.subtle, 'digest').mockImplementation(slow(realDigest) as typeof crypto.subtle.digest);
    const a = hangingProvider(), b = hangingProvider(), c = hangingProvider();
    const { r, deps } = timed({ gemini: a.call, 'workers-ai': b.call, nebius: c.call });
    const box = await start(r, deps, a);
    await advance(PROPOSED.totalFirstByteMs);
    expect((await answered(box)).status).toBe(503);
    expect(c.seen).toHaveLength(0);
    vi.restoreAllMocks();
  });

  it('inside the budget failover still works: silent primary at 30 s, the fallback answers', async () => {
    const a = hangingProvider(), b = okProvider('B');
    const { r, deps } = timed({ gemini: a.call, 'workers-ai': b.call });
    const box = await start(r, deps, a);
    await advance(PROPOSED.firstByteMs);
    expect((await answered(box)).status).toBe(200);
    expect(await (await answered(box)).text()).toContain('B');
    expect(b.seen).toHaveLength(1);
  });

  it('a budget smaller than the per-entry timer caps the first attempt too', async () => {
    const a = hangingProvider(), b = okProvider('B');
    const { r, deps } = timed({ gemini: a.call, 'workers-ai': b.call }, { SS_TOTAL_FIRST_BYTE_MS: '5000' });
    const box = await start(r, deps, a);
    await advance(5_000);
    expect((await answered(box)).status).toBe(503);
    expect(a.seen).toHaveLength(1);
    expect(b.seen).toHaveLength(0);
  });
});
