import fc from 'fast-check';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { RECONCILE_FIRST_MS, RECONCILE_SECOND_MS } from '../../src/config/thresholds';
import { createActionQueue, idemKey, type ActionJob } from '../../src/ports/action-queue';
import type { DirectOutcome, RunDirect } from '../../src/ports/direct-action-port';
import { synthesize } from '../../src/ports/receipt-map';
import type { ReceiptStatus } from '../../src/types/receipt';
import type { Effect } from '../../src/types/effects';

const job = (over: Partial<ActionJob> = {}): ActionJob => ({
  flow: 'booking', step: 'review', action: 'book_room', args: { room: 'garden', nights: 2 }, ...over,
});
const outcome = (status: ReceiptStatus, effect: Effect, action = 'book_room'): DirectOutcome => {
  const m = synthesize(action, status, 'r1', effect);
  return status === 'succeeded' ? { ...m, receipt: { ...m.receipt, output: { found: true } } } : m;
};

afterEach(() => vi.useRealTimers());

describe('idemKey = SHA-256(JCS({flow, step, action, args}))', () => {
  it('is 64 hex characters', async () => {
    expect(await idemKey(job())).toMatch(/^[0-9a-f]{64}$/);
  });

  it('property: independent of argument key order; changes with any of flow, step, action, args', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.dictionary(fc.string({ minLength: 1, maxLength: 6 }), fc.oneof(fc.integer(), fc.string(), fc.boolean())),
        async (args) => {
          const reversed = Object.fromEntries(Object.entries(args).reverse());
          const base = await idemKey(job({ args }));
          expect(base).toBe(await idemKey(job({ args: reversed })));
          expect(base).not.toBe(await idemKey(job({ args, flow: 'other' })));
          expect(base).not.toBe(await idemKey(job({ args, step: 'other' })));
          expect(base).not.toBe(await idemKey(job({ args, action: 'hold_room' })));
          expect(base).not.toBe(await idemKey(job({ args: { ...args, [`${Object.keys(args).join('')}+`]: 1 } })));
        },
      ),
      { numRuns: 25 },
    );
  }, 30_000);

  it('same flow, step and args but a different action gives a different key', async () => {
    const a = await idemKey(job({ action: 'hold_room' }));
    const b = await idemKey(job({ action: 'book_room' }));
    expect(a).not.toBe(b);
  });

  it('does not depend on sly_data (personal values are never part of the key)', async () => {
    expect(await idemKey(job())).toBe(await idemKey(job({ slyData: { guestName: 'x' } })));
  });

  it('two actions on one step with identical args both run (no false duplicate)', async () => {
    const run = vi.fn<RunDirect>(async (action) => outcome('succeeded', 'read', action));
    const q = createActionQueue({ run });
    const first = await q.enqueue(job({ action: 'hold_room' }));
    const second = await q.enqueue(job({ action: 'book_room' }));
    expect([first.duplicate, second.duplicate]).toEqual([false, false]);
    expect(run).toHaveBeenCalledTimes(2);
  });
});

describe('enqueue', () => {
  it('runs one action at a time, in order', async () => {
    const order: string[] = [];
    const gates: (() => void)[] = [];
    const run: RunDirect = (action) =>
      new Promise((resolve) => {
        order.push(`start ${action}`);
        gates.push(() => { order.push(`end ${action}`); resolve(outcome('succeeded', 'read', action)); });
      });
    const q = createActionQueue({ run });
    const a = q.enqueue(job({ action: 'a', step: 's1' }));
    const b = q.enqueue(job({ action: 'b', step: 's2' }));
    await vi.waitFor(() => expect(order).toEqual(['start a']));
    gates[0]?.();
    await a;
    await vi.waitFor(() => expect(order).toEqual(['start a', 'end a', 'start b']));
    gates[1]?.();
    await b;
    expect(order).toEqual(['start a', 'end a', 'start b', 'end b']);
  });

  it('a second activation while the first is running joins it and runs nothing (S-12d)', async () => {
    let finish: () => void = () => undefined;
    const run = vi.fn<RunDirect>(() => new Promise((r) => { finish = () => r(outcome('succeeded', 'irreversible')); }));
    const q = createActionQueue({ run });
    const first = q.enqueue(job());
    const second = q.enqueue(job());
    await vi.waitFor(() => expect(run).toHaveBeenCalledTimes(1));
    finish();
    const [a, b] = await Promise.all([first, second]);
    expect(run).toHaveBeenCalledTimes(1);
    expect([a.duplicate, b.duplicate]).toEqual([false, true]);
    expect(b.idemKey).toBe(a.idemKey);
    expect(b.receipt).toEqual(a.receipt);
  });

  describe('claims in the order enqueue was called, whatever order the key digests finish in', () => {
    afterEach(() => vi.restoreAllMocks());

    /** Holds every digest until the test lets it go, newest first: the order a slow thread pool could produce. */
    function lateDigests(): { pump(): Promise<void> } {
      const real = crypto.subtle.digest.bind(crypto.subtle);
      const waiting: (() => void)[] = [];
      vi.spyOn(crypto.subtle, 'digest').mockImplementation(
        (...args: Parameters<typeof real>) => new Promise((resolve) => void waiting.push(() => resolve(real(...args)))),
      );
      return {
        async pump() {
          for (let i = 0; i < 40; i++) {
            waiting.pop()?.();
            await new Promise((r) => setTimeout(r, 0));
          }
        },
      };
    }

    it('the first of two identical presses is the one that runs; the second joins it', async () => {
      const digests = lateDigests();
      const run = vi.fn<RunDirect>(async () => outcome('succeeded', 'irreversible'));
      const q = createActionQueue({ run });
      const first = q.enqueue(job());
      const second = q.enqueue(job());
      await digests.pump();
      const [a, b] = await Promise.all([first, second]);
      expect([a.duplicate, b.duplicate]).toEqual([false, true]);
      expect(run).toHaveBeenCalledTimes(1);
    });

    it('two different jobs run in the order they were enqueued', async () => {
      const digests = lateDigests();
      const order: string[] = [];
      const run = vi.fn<RunDirect>(async (action) => {
        order.push(action);
        return outcome('succeeded', 'write', action);
      });
      const q = createActionQueue({ run });
      const a = q.enqueue(job({ action: 'release_hold' }));
      const b = q.enqueue(job({ action: 'hold_room' }));
      await digests.pump();
      await Promise.all([a, b]);
      expect(order).toEqual(['release_hold', 'hold_room']);
    });
  });

  it('an irreversible success is never run again: the key stays (R3)', async () => {
    const run = vi.fn<RunDirect>(async () => outcome('succeeded', 'irreversible'));
    const q = createActionQueue({ run });
    await q.enqueue(job());
    expect((await q.enqueue(job())).duplicate).toBe(true);
    expect(run).toHaveBeenCalledTimes(1);
  });

  it('an unknown outcome on a non-read action is never retried and asks for reconcile', async () => {
    for (const effect of ['write', 'irreversible'] as const) {
      const run = vi.fn<RunDirect>(async () => outcome('unknown', effect));
      const q = createActionQueue({ run });
      const first = await q.enqueue(job());
      const again = await q.enqueue(job());
      expect(first.needsReconcile).toBe(true);
      expect(again.duplicate).toBe(true);
      expect(run).toHaveBeenCalledTimes(1);
    }
  });

  it('a read may run again, even after unknown; cancelled and error release the key', async () => {
    const cases: [ReceiptStatus, Effect][] = [
      ['succeeded', 'read'], ['unknown', 'read'], ['cancelled', 'irreversible'], ['error', 'irreversible'], ['succeeded', 'write'],
    ];
    for (const [status, effect] of cases) {
      const run = vi.fn<RunDirect>(async () => outcome(status, effect));
      const q = createActionQueue({ run });
      const first = await q.enqueue(job());
      expect(first.needsReconcile).toBe(false);
      expect((await q.enqueue(job())).duplicate).toBe(false);
      expect(run).toHaveBeenCalledTimes(2);
    }
  });

  it('passes an earlier action (D-91) to the run, and it is not part of the idempotency key', async () => {
    const run = vi.fn<RunDirect>(async () => outcome('succeeded', 'write', 'hold_room'));
    const q = createActionQueue({ run });
    const first = { action: 'release_hold', args: { holdId: 'H-1' } };
    await q.enqueue(job({ action: 'hold_room', first }));
    expect(run).toHaveBeenLastCalledWith('hold_room', job().args, undefined, first);
    expect(await idemKey(job({ action: 'hold_room', first }))).toBe(await idemKey(job({ action: 'hold_room' })));
  });

  it('passes slyData to the run, and a throwing run does not wedge the queue', async () => {
    const run = vi.fn<RunDirect>()
      .mockRejectedValueOnce(new Error('boom'))
      .mockResolvedValue(outcome('succeeded', 'read'));
    const q = createActionQueue({ run });
    await expect(q.enqueue(job({ step: 'a' }))).rejects.toThrow('boom');
    const ok = await q.enqueue(job({ step: 'b', slyData: { guestName: 'x' } }));
    expect(ok.receipt.status).toBe('succeeded');
    expect(run).toHaveBeenLastCalledWith('book_room', job().args, { guestName: 'x' }, undefined);
    // the failed key was released
    expect((await q.enqueue(job({ step: 'a' }))).duplicate).toBe(false);
  });
});

describe('reconcile: reads at RECONCILE_FIRST_MS and RECONCILE_SECOND_MS (S-13)', () => {
  const read = (found: boolean) => ({ action: 'find_booking', args: { holdId: 'h1' }, found: () => found });
  const setup = (results: DirectOutcome[]) => {
    vi.useFakeTimers();
    const run = vi.fn<RunDirect>();
    for (const r of results) run.mockResolvedValueOnce(r);
    return { run, q: createActionQueue({ run }) };
  };
  const found = outcome('succeeded', 'read', 'find_booking');

  it('found on the first read', async () => {
    const { run, q } = setup([found]);
    const p = q.reconcile(read(true));
    await vi.advanceTimersByTimeAsync(RECONCILE_FIRST_MS - 1);
    expect(run).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(await p).toBe('succeeded');
    expect(run).toHaveBeenCalledTimes(1);
  });

  it('none, then found by the second read at 15 s from the start', async () => {
    const { run, q } = setup([found, found]);
    let n = 0;
    const p = q.reconcile({ ...read(false), found: () => ++n === 2 });
    await vi.advanceTimersByTimeAsync(RECONCILE_FIRST_MS);
    expect(run).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(RECONCILE_SECOND_MS - RECONCILE_FIRST_MS - 1);
    expect(run).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(await p).toBe('succeeded');
  });

  it('none twice is not_found; it never runs the write again', async () => {
    const { run, q } = setup([found, found]);
    const p = q.reconcile(read(false));
    await vi.advanceTimersByTimeAsync(RECONCILE_SECOND_MS);
    expect(await p).toBe('not_found');
    expect(run.mock.calls.map((c) => c[0])).toEqual(['find_booking', 'find_booking']);
  });

  it('none twice releases the unknown call: the same job may run again under a new key, and two quick presses still join one attempt (S-13, R3)', async () => {
    const { run, q } = setup([outcome('unknown', 'irreversible'), found, found, outcome('succeeded', 'irreversible')]);
    const first = await q.enqueue(job());
    expect(first.needsReconcile).toBe(true);
    expect((await q.enqueue(job())).duplicate).toBe(true); // while the outcome is unknown a repeat press joins it
    const p = q.reconcile(read(false));
    await vi.advanceTimersByTimeAsync(RECONCILE_SECOND_MS);
    expect(await p).toBe('not_found');
    const [again, twice] = await Promise.all([q.enqueue(job()), q.enqueue(job())]);
    expect([again.duplicate, twice.duplicate]).toEqual([false, true]);
    expect(again.idemKey).not.toBe(first.idemKey);
    expect(twice.idemKey).toBe(again.idemKey);
    expect(run.mock.calls.map((c) => c[0])).toEqual(['book_room', 'find_booking', 'find_booking', 'book_room']);
  });

  it('found, or unreadable, keeps the key: the write is never run again (R3)', async () => {
    for (const [reads, verdict] of [[[found], 'succeeded'], [[outcome('error', 'read', 'find_booking')], 'unknown']] as const) {
      const { run, q } = setup([outcome('unknown', 'irreversible'), ...reads]);
      await q.enqueue(job());
      const p = q.reconcile(read(true));
      await vi.advanceTimersByTimeAsync(RECONCILE_FIRST_MS);
      expect(await p).toBe(verdict);
      expect((await q.enqueue(job())).duplicate).toBe(true);
      expect(run.mock.calls.map((c) => c[0])).toEqual(['book_room', 'find_booking']);
    }
  });

  it('a read that errors or is unknown gives unknown (StillUnknown), with no second read', async () => {
    for (const status of ['error', 'unknown'] as const) {
      const { run, q } = setup([outcome(status, 'read', 'find_booking')]);
      const p = q.reconcile(read(false));
      await vi.advanceTimersByTimeAsync(RECONCILE_FIRST_MS);
      expect(await p).toBe('unknown');
      expect(run).toHaveBeenCalledTimes(1);
    }
  });
});
