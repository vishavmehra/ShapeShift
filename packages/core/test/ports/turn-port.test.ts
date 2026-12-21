import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PARTNER_ABANDON_MS, TURN_SLOW_MS } from '../../src/config/thresholds';
import { createAskGauge } from '../../src/ports/ask-guards';
import { createTurnPort } from '../../src/ports/turn-port';
import { asEngine, FakeEngine, type FakeStream } from './fake-engine';

const done = (result: unknown = { text: 'ok' }) => ({ type: 'turn.completed', result });
const flush = () => vi.advanceTimersByTimeAsync(0);

function setup() {
  const engine = new FakeEngine();
  const gauge = createAskGauge();
  const port = createTurnPort({ engine: asEngine(engine), gauge });
  const stream = (i: number): FakeStream => {
    const s = engine.streams[i];
    if (!s) throw new Error(`no stream ${i}`);
    return s;
  };
  return { engine, gauge, port, stream };
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe('turn lock and generation (S-20)', () => {
  it('completes with the runtime result and passes slyData through', async () => {
    const { engine, port, stream } = setup();
    const events: string[] = [];
    const p = port.run('Is breakfast included?', { slyData: { step: 'review' } }, { onEvent: (e) => events.push(e.type) });
    await flush();
    stream(0).push({ type: 'agent.output.delta' });
    stream(0).push(done({ text: 'Yes' }));
    expect(await p).toEqual({ status: 'completed', result: { text: 'Yes' } });
    expect(events).toEqual(['agent.output.delta', 'turn.completed']);
    expect(engine.streamCalls[0]).toEqual({ text: 'Is breakfast included?', options: { slyData: { step: 'review' } } });
  });

  it('runs one turn at a time: the second starts only after the first completes', async () => {
    const { engine, port, stream } = setup();
    const first = port.run('one');
    const second = port.run('two');
    await flush();
    expect(engine.streamCalls.map((c) => c.text)).toEqual(['one']);
    stream(0).push(done('a'));
    await first;
    await flush();
    expect(engine.streamCalls.map((c) => c.text)).toEqual(['one', 'two']);
    stream(1).push(done('b'));
    expect(await second).toEqual({ status: 'completed', result: 'b' });
  });

  it('bumps the generation for each turn', async () => {
    const { port, stream } = setup();
    expect(port.generation()).toBe(0);
    const p = port.run('x');
    await flush();
    expect(port.generation()).toBe(1);
    stream(0).push(done());
    await p;
  });

  it('turn.failed, a stream that throws, a stream that just ends and a streamTurn that throws are all "failed"', async () => {
    const t = setup();
    const a = t.port.run('a');
    await flush();
    t.stream(0).push({ type: 'turn.failed' });
    expect(await a).toEqual({ status: 'failed' });

    const b = t.port.run('b');
    await flush();
    t.stream(1).close();
    expect(await b).toEqual({ status: 'failed' });

    vi.spyOn(t.engine, 'streamTurn').mockImplementationOnce(() => { throw new Error('x'); });
    expect(await t.port.run('c')).toEqual({ status: 'failed' });

    // the lock was released by the failure: the next turn starts
    const d = t.port.run('d');
    await flush();
    t.stream(2).push(done());
    expect((await d).status).toBe('completed');
  });
});

describe('abandoning a silent turn (S-30 peer_hang)', () => {
  it('abandons after PARTNER_ABANDON_MS of silence, drops late events, releases the lock', async () => {
    const { engine, port, stream } = setup();
    const seen: string[] = [];
    const p = port.run('slow peer', {}, { onEvent: (e) => seen.push(e.type) });
    await flush();
    await vi.advanceTimersByTimeAsync(PARTNER_ABANDON_MS);
    expect(await p).toEqual({ status: 'abandoned' });

    stream(0).push({ type: 'agent.output.delta' });
    stream(0).push(done('late'));
    await flush();
    expect(seen).toEqual([]);
    expect(port.steer('hello')).toBe(false);

    const next = port.run('again');
    await flush();
    expect(engine.streamCalls.map((c) => c.text)).toEqual(['slow peer', 'again']);
    stream(1).push(done('fresh'));
    expect(await next).toEqual({ status: 'completed', result: 'fresh' });
  });

  it('S3-15: calls onAbandon once when it abandons, not when the turn completes or fails', async () => {
    const engine = new FakeEngine();
    const onAbandon = vi.fn();
    const port = createTurnPort({ engine: asEngine(engine), onAbandon });
    const p = port.run('slow peer');
    await flush();
    await vi.advanceTimersByTimeAsync(PARTNER_ABANDON_MS);
    expect(await p).toEqual({ status: 'abandoned' });
    expect(onAbandon).toHaveBeenCalledTimes(1);

    const q = port.run('fine');
    await flush();
    engine.streams[1]?.push(done());
    await q;
    const r = port.run('broken');
    await flush();
    engine.streams[2]?.push({ type: 'turn.failed' });
    await r;
    expect(onAbandon).toHaveBeenCalledTimes(1);
  });

  it('S3-15: an onAbandon that throws still abandons and frees the lock', async () => {
    const engine = new FakeEngine();
    const port = createTurnPort({ engine: asEngine(engine), onAbandon: () => { throw new Error('x'); } });
    const p = port.run('slow peer');
    await flush();
    await vi.advanceTimersByTimeAsync(PARTNER_ABANDON_MS);
    expect(await p).toEqual({ status: 'abandoned' });
    const next = port.run('again');
    await flush();
    engine.streams[1]?.push(done());
    expect(await next).toMatchObject({ status: 'completed' });
  });

  it('any event restarts the silence clock', async () => {
    const { port, stream } = setup();
    const p = port.run('x');
    await flush();
    for (let i = 0; i < 3; i++) {
      await vi.advanceTimersByTimeAsync(PARTNER_ABANDON_MS - 1);
      stream(0).push({ type: 'tool.progress' });
      await flush();
    }
    stream(0).push(done());
    expect((await p).status).toBe('completed');
  });

  it('does not count the time the visitor spends on a consent or confirm card', async () => {
    const { port, gauge, stream } = setup();
    let closeCard: () => void = () => undefined;
    void gauge.track(() => new Promise<void>((r) => (closeCard = r)));
    let outcome: string | undefined;
    const p = port.run('x').then((o) => (outcome = o.status));
    await vi.advanceTimersByTimeAsync(PARTNER_ABANDON_MS * 3);
    expect(outcome).toBeUndefined();
    closeCard();
    await vi.advanceTimersByTimeAsync(PARTNER_ABANDON_MS);
    await p;
    expect(outcome).toBe('abandoned');
    expect(stream(0)).toBeDefined();
  });
});

describe('is there a current turn (D-79)', () => {
  it('false before any turn, true while one runs, false once it ends (any way)', async () => {
    const { port, stream } = setup();
    expect(port.isCurrent()).toBe(false);
    const p = port.run('hello');
    await flush();
    expect(port.isCurrent()).toBe(true);
    stream(0).push(done());
    await p;
    expect(port.isCurrent()).toBe(false);
    const q = port.run('again');
    await flush();
    stream(1).push({ type: 'turn.failed' });
    await q;
    expect(port.isCurrent()).toBe(false);
  });

  it('false once the turn is abandoned, though the runtime keeps running it', async () => {
    const { port, stream } = setup();
    const p = port.run('slow peer');
    await flush();
    await vi.advanceTimersByTimeAsync(PARTNER_ABANDON_MS);
    expect(await p).toEqual({ status: 'abandoned' });
    expect(port.isCurrent()).toBe(false);
    stream(0).push({ type: 'agent.output.delta' }); // late events do not bring it back
    await flush();
    expect(port.isCurrent()).toBe(false);
  });

  it('a newer turn is current even while an older, abandoned one is still running in the runtime', async () => {
    const { port } = setup();
    const p = port.run('slow peer');
    await flush();
    await vi.advanceTimersByTimeAsync(PARTNER_ABANDON_MS);
    await p;
    const next = port.run('again');
    await flush();
    expect(port.isCurrent()).toBe(true);
    void next;
  });

  it('asks the runtime to stop an abandoned stream only if its stream can be stopped', async () => {
    const engine = new FakeEngine();
    const port = createTurnPort({ engine: asEngine(engine) });
    const p = port.run('slow peer');
    await flush();
    const cancel = vi.fn();
    (engine.streams[0] as unknown as { cancel: () => void }).cancel = cancel; // a later runtime might add it
    await vi.advanceTimersByTimeAsync(PARTNER_ABANDON_MS);
    await p;
    expect(cancel).toHaveBeenCalledTimes(1);
  });

  it('a stream with no way to stop it is simply left (the runtime at the pin has none), and a cancel that throws changes nothing', async () => {
    for (const cancel of [undefined, () => { throw new Error('x'); }]) {
      const engine = new FakeEngine();
      const port = createTurnPort({ engine: asEngine(engine) });
      const p = port.run('slow peer');
      await flush();
      if (cancel) (engine.streams[0] as unknown as { cancel: () => void }).cancel = cancel;
      await vi.advanceTimersByTimeAsync(PARTNER_ABANDON_MS);
      expect(await p).toEqual({ status: 'abandoned' });
    }
  });
});

describe('slow notice and steering', () => {
  it('calls onSlow at TURN_SLOW_MS when nothing has been said yet', async () => {
    const { port, stream } = setup();
    const onSlow = vi.fn();
    const p = port.run('x', {}, { onSlow });
    await vi.advanceTimersByTimeAsync(TURN_SLOW_MS - 1);
    expect(onSlow).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(onSlow).toHaveBeenCalledTimes(1);
    stream(0).push(done());
    await p;
  });

  it('does not call onSlow once the first output arrived', async () => {
    const { port, stream } = setup();
    const onSlow = vi.fn();
    const p = port.run('x', {}, { onSlow });
    await flush();
    stream(0).push({ type: 'agent.output.delta' });
    await vi.advanceTimersByTimeAsync(TURN_SLOW_MS * 2);
    expect(onSlow).not.toHaveBeenCalled();
    stream(0).push(done());
    await p;
  });

  it('steer goes to the running stream and says false when none is running', async () => {
    const { port, stream } = setup();
    expect(port.steer('nobody')).toBe(false);
    const p = port.run('x');
    await flush();
    expect(port.steer('also check breakfast')).toBe(true);
    expect(stream(0).steered).toEqual(['also check breakfast']);
    stream(0).steerResult = false; // the turn closed in the same instant
    expect(port.steer('too late')).toBe(false);
    stream(0).push(done());
    await p;
    expect(port.steer('after')).toBe(false);
  });
});
