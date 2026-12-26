// `TurnPort.abandon()`: the visitor lets the running turn go (Esc in the Concierge panel, or a move to another
// step; flow.md S-20). Same effects as the silence timer (turn-port.ts `arm`): the generation moves on, late events are
// dropped, the lock is freed, the runtime is asked to stop only if it can, and `onAbandon` closes a stale dialog.
//
// These tests are `it.fails` UNTIL PORTS APPLIES the diff in scratchpad/integration/b2/register.txt (section
// "TurnAbandoned"): `abandon` does not exist on the port today, so each body throws and vitest counts that as the
// expected failure. When ports has applied the diff the bodies pass and vitest reports the `.fails` as failing:
// then change every `it.fails` below to `it`. (`abandon` is read through `abandonOf` so this file type-checks both
// before and after the port gains the method.)
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createTurnPort, type TurnPort } from '../../src/ports/turn-port';
import { asEngine, FakeEngine } from './fake-engine';

const done = (result: unknown = { text: 'ok' }) => ({ type: 'turn.completed', result });
const flush = () => vi.advanceTimersByTimeAsync(0);

type Abandon = () => boolean;
const abandonOf = (port: TurnPort): Abandon => {
  const fn = (port as TurnPort & { abandon?: Abandon }).abandon;
  if (fn === undefined) throw new Error('TurnPort.abandon is not there yet (scratchpad/integration/b2/register.txt)');
  return fn.bind(port);
};

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe('TurnPort.abandon (the visitor lets the turn go)', () => {
  it('abandons the running turn: outcome abandoned, generation moves on, late events dropped, lock freed', async () => {
    const engine = new FakeEngine();
    const onAbandon = vi.fn();
    const port = createTurnPort({ engine: asEngine(engine), onAbandon });
    const seen: string[] = [];
    const p = port.run('a question', {}, { onEvent: (e) => seen.push(e.type) });
    await flush();
    const before = port.generation();
    expect(abandonOf(port)()).toBe(true);
    expect(await p).toEqual({ status: 'abandoned' });
    expect(port.generation()).toBe(before + 1);
    expect(port.isCurrent()).toBe(false);
    expect(onAbandon).toHaveBeenCalledTimes(1);

    engine.streams[0]?.push({ type: 'agent.output.delta' });
    engine.streams[0]?.push(done('late'));
    await flush();
    expect(seen).toEqual([]);

    const next = port.run('again');
    await flush();
    engine.streams[1]?.push(done('fresh'));
    expect(await next).toEqual({ status: 'completed', result: 'fresh' });
  });

  it('says false when no turn is running, and changes nothing', async () => {
    const engine = new FakeEngine();
    const onAbandon = vi.fn();
    const port = createTurnPort({ engine: asEngine(engine), onAbandon });
    expect(abandonOf(port)()).toBe(false);
    expect(port.generation()).toBe(0);
    expect(onAbandon).not.toHaveBeenCalled();

    const p = port.run('x');
    await flush();
    engine.streams[0]?.push(done());
    await p;
    expect(abandonOf(port)()).toBe(false); // the turn ended by itself
    expect(onAbandon).not.toHaveBeenCalled();
  });

  it('asks the runtime to stop the stream only if it can, and a cancel that throws changes nothing', async () => {
    for (const cancel of [vi.fn(), vi.fn(() => { throw new Error('x'); })]) {
      const engine = new FakeEngine();
      const port = createTurnPort({ engine: asEngine(engine) });
      const p = port.run('x');
      await flush();
      (engine.streams[0] as unknown as { cancel: () => void }).cancel = cancel;
      expect(abandonOf(port)()).toBe(true);
      expect(await p).toEqual({ status: 'abandoned' });
      expect(cancel).toHaveBeenCalledTimes(1);
    }
  });

  it('the silence timer no longer fires for a turn that was already abandoned (one abandon per turn)', async () => {
    const engine = new FakeEngine();
    const onAbandon = vi.fn();
    const port = createTurnPort({ engine: asEngine(engine), onAbandon });
    const p = port.run('x');
    await flush();
    abandonOf(port)();
    await p;
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(onAbandon).toHaveBeenCalledTimes(1);
  });
});
