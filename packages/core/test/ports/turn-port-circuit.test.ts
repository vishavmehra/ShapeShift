// flow.md F-10 / architecture.md tier table: "Proxy 5xx/429 for 60 s" opens tier T-no-models. The turn port is the only place that
// sees turn outcomes, so it tells the shell: onUnavailable(listener(on)). The number is TURN_CIRCUIT_MS (config/thresholds.ts).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TURN_CIRCUIT_MS } from '../../src/config/thresholds';
import { createTurnPort, type TurnPort } from '../../src/ports/turn-port';
import { asEngine, FakeEngine } from './fake-engine';

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

/** One turn that ends the way the test says; returns once the port has settled it. */
async function turn(port: TurnPort, engine: FakeEngine, end: 'turn.failed' | 'turn.completed'): Promise<void> {
  const done = port.run('q');
  await vi.advanceTimersByTimeAsync(0);
  engine.streams.at(-1)?.push({ type: end });
  await done;
}

function setup(): { port: TurnPort; engine: FakeEngine; seen: boolean[] } {
  const engine = new FakeEngine();
  const port = createTurnPort({ engine: asEngine(engine) });
  const seen: boolean[] = [];
  port.onUnavailable((on) => seen.push(on));
  return { port, engine, seen };
}

describe('the turn port signals tier T-no-models', () => {
  it('opens when turns keep failing for TURN_CIRCUIT_MS, and not before', async () => {
    const { port, engine, seen } = setup();
    await turn(port, engine, 'turn.failed');
    await vi.advanceTimersByTimeAsync(TURN_CIRCUIT_MS - 1_000);
    await turn(port, engine, 'turn.failed');
    expect(seen).toEqual([]); // one second short of the window
    await vi.advanceTimersByTimeAsync(1_000);
    await turn(port, engine, 'turn.failed');
    expect(seen).toEqual([true]);
  });

  it('a success in between starts the count again', async () => {
    const { port, engine, seen } = setup();
    await turn(port, engine, 'turn.failed');
    await vi.advanceTimersByTimeAsync(TURN_CIRCUIT_MS / 2);
    await turn(port, engine, 'turn.completed');
    await vi.advanceTimersByTimeAsync(TURN_CIRCUIT_MS / 2);
    await turn(port, engine, 'turn.failed');
    expect(seen).toEqual([]);
  });

  it('a lone old failure does not count: failures further apart than the window are not one run', async () => {
    const { port, engine, seen } = setup();
    await turn(port, engine, 'turn.failed');
    await vi.advanceTimersByTimeAsync(TURN_CIRCUIT_MS * 3);
    await turn(port, engine, 'turn.failed');
    expect(seen).toEqual([]);
  });

  it('closes on the first success, and says so once', async () => {
    const { port, engine, seen } = setup();
    await turn(port, engine, 'turn.failed');
    await vi.advanceTimersByTimeAsync(TURN_CIRCUIT_MS);
    await turn(port, engine, 'turn.failed');
    await turn(port, engine, 'turn.completed');
    await turn(port, engine, 'turn.completed');
    expect(seen).toEqual([true, false]);
  });

  it('closes by itself after TURN_CIRCUIT_MS (the Concierge asks nothing while on), and the next failure opens it again at once', async () => {
    const { port, engine, seen } = setup();
    await turn(port, engine, 'turn.failed');
    await vi.advanceTimersByTimeAsync(TURN_CIRCUIT_MS);
    await turn(port, engine, 'turn.failed');
    expect(seen).toEqual([true]);
    await vi.advanceTimersByTimeAsync(TURN_CIRCUIT_MS);
    expect(seen).toEqual([true, false]);
    await turn(port, engine, 'turn.failed');
    expect(seen).toEqual([true, false, true]);
  });

  it('an abandoned turn counts as neither a failure nor a success', async () => {
    const { port, engine, seen } = setup();
    await turn(port, engine, 'turn.failed');
    await vi.advanceTimersByTimeAsync(TURN_CIRCUIT_MS);
    const letGo = port.run('q');
    await vi.advanceTimersByTimeAsync(0);
    expect(port.abandon()).toBe(true);
    await letGo;
    expect(seen).toEqual([]); // not a success: nothing to close, and not a failure: nothing opened
    await turn(port, engine, 'turn.failed');
    expect(seen).toEqual([true]); // the first failure was still the start of the run
  });

  it('a listener added while on is told at once, and stops when it unsubscribes', async () => {
    const { port, engine } = setup();
    await turn(port, engine, 'turn.failed');
    await vi.advanceTimersByTimeAsync(TURN_CIRCUIT_MS);
    await turn(port, engine, 'turn.failed');
    const late: boolean[] = [];
    const stop = port.onUnavailable((on) => late.push(on));
    expect(late).toEqual([true]);
    stop();
    await turn(port, engine, 'turn.completed');
    expect(late).toEqual([true]);
  });

  it('a throwing listener does not stop the others', async () => {
    const { port, engine, seen } = setup();
    port.onUnavailable(() => {
      throw new Error('screen is gone');
    });
    await turn(port, engine, 'turn.failed');
    await vi.advanceTimersByTimeAsync(TURN_CIRCUIT_MS);
    await turn(port, engine, 'turn.failed');
    expect(seen).toEqual([true]);
  });
});
