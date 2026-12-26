// What the listed sites proposed in one turn (ports/proposal-capture.ts) and the turn port's `onProposals` (D-149).
// A hand-made EventTarget stands in for the TraceBus: the pinned runtime's real bus is proven by
// sites/steward/test/peer-capture.test.mjs, so the VERIFY marker stays until a core test uses it.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PARTNER_ABANDON_MS } from '../../src/config/thresholds';
import { createSpans } from '../../src/obs/spans';
import { capturePeerTurns, type PeerTurn } from '../../src/ports/proposal-capture';
import { createTurnPort } from '../../src/ports/turn-port';
import { asEngine, FakeEngine, FakeTrace } from './fake-engine';

const bus = () => {
  const target = new EventTarget();
  const emit = (detail: Record<string, unknown>): void => void target.dispatchEvent(new CustomEvent('event', { detail }));
  return {
    target,
    emit,
    start: (id: string, kind = 'run', parent?: string) => emit({ phase: 'start', kind, id, ...(parent === undefined ? {} : { parent }) }),
    end: (id: string, kind = 'run') => emit({ phase: 'end', kind, id }),
    note: (parent: string, origin: string, presentation: unknown = { version: 1, components: [{ kind: 'text', text: origin }] }) =>
      emit({ phase: 'note', kind: 'presentation_proposal', parent, origin, presentation }),
  };
};
const PEER = 'seabreeze.test';

describe('capturePeerTurns', () => {
  it('passes on a turn that ended with proposals: every one, in arrival order', () => {
    const b = bus();
    const seen: PeerTurn[] = [];
    capturePeerTurns(b.target, (t) => seen.push(t));
    b.start('t1');
    b.start('s1', 'agent', 't1');
    b.note('s1', 'a.test');
    b.note('s1', 'b.test');
    expect(seen).toEqual([]); // not until the turn ends
    b.end('t1');
    expect(seen.map((t) => [t.id, t.parts.map((p) => p.origin)])).toEqual([['t1', ['a.test', 'b.test']]]);
  });

  it('a turn with no proposal, or a note with no presentation, calls nothing', () => {
    const b = bus();
    const seen: PeerTurn[] = [];
    capturePeerTurns(b.target, (t) => seen.push(t));
    b.start('t1');
    b.end('t1');
    b.start('t2');
    b.emit({ phase: 'note', kind: 'presentation_proposal', parent: 't2', origin: PEER, presentation: null });
    b.emit({ phase: 'note', kind: 'something_else', parent: 't2', origin: PEER, presentation: { version: 1, components: [] } });
    b.end('t2');
    expect(seen).toEqual([]);
  });

  it('credits a note to the turn its span belongs to, not to the turn that started last', () => {
    const b = bus();
    const seen: PeerTurn[] = [];
    capturePeerTurns(b.target, (t) => seen.push(t));
    b.start('t1');
    b.start('s1', 'agent', 't1');
    b.start('t2'); // a second turn opens while the first still runs
    b.note('s1', 'first.test');
    b.end('t1');
    b.end('t2');
    expect(seen.map((t) => [t.id, t.parts.map((p) => p.origin)])).toEqual([['t1', ['first.test']]]);
  });

  it('dropOpen: a turn open then is never passed on; one that starts after is', () => {
    const b = bus();
    const seen: PeerTurn[] = [];
    const capture = capturePeerTurns(b.target, (t) => seen.push(t));
    b.start('t1');
    b.note('t1', PEER);
    capture.dropOpen();
    b.end('t1');
    b.start('t2');
    b.note('t2', PEER);
    b.end('t2');
    expect(seen.map((t) => t.id)).toEqual(['t2']);
  });

  it('a throw from the listener does not stop the next turn; stop() ends listening', () => {
    const b = bus();
    const seen: string[] = [];
    const capture = capturePeerTurns(b.target, (t) => {
      seen.push(t.id);
      throw new Error('screen failed');
    });
    for (const id of ['t1', 't2']) {
      b.start(id);
      b.note(id, PEER);
      b.end(id);
    }
    capture.stop();
    b.start('t3');
    b.note('t3', PEER);
    b.end('t3');
    expect(seen).toEqual(['t1', 't2']);
  });

  it('ignores records that are not objects, without throwing', () => {
    const b = bus();
    capturePeerTurns(b.target, () => undefined);
    b.target.dispatchEvent(new CustomEvent('event', { detail: 'text' }));
    b.target.dispatchEvent(new Event('event'));
    b.emit({ phase: 'start' }); // no id
  });
});

describe('the turn port: onProposals', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  const make = () => {
    const b = bus();
    const engine = new FakeEngine();
    const runtime = new FakeTrace();
    const spans = createSpans(runtime);
    const port = createTurnPort({ engine: asEngine(engine), spans, trace: b.target });
    return { b, engine, port, runtime };
  };

  it('delivers a turn as it ends, to every listener, until the listener stops', () => {
    const { b, port } = make();
    const one: string[] = [];
    const two: string[] = [];
    const stop = port.onProposals((t) => one.push(t.id));
    port.onProposals((t) => two.push(t.id));
    b.start('t1');
    b.note('t1', PEER);
    b.end('t1');
    stop();
    b.start('t2');
    b.note('t2', PEER);
    b.end('t2');
    expect([one, two]).toEqual([['t1'], ['t1', 't2']]);
  });

  it('holds the latest turn that ended before anyone listened, and gives it once to the first listener (the boot race)', () => {
    const { b, port } = make();
    for (const id of ['t1', 't2']) {
      b.start(id);
      b.note(id, PEER);
      b.end(id);
    }
    const first: string[] = [];
    const second: string[] = [];
    port.onProposals((t) => first.push(t.id));
    port.onProposals((t) => second.push(t.id));
    expect([first, second]).toEqual([['t2'], []]);
  });

  it('a turn the port abandons is never passed on, even if the runtime finishes it later', async () => {
    const { b, engine, port } = make();
    const seen: string[] = [];
    port.onProposals((t) => seen.push(t.id));
    const turn = port.run('Hello');
    await vi.advanceTimersByTimeAsync(0);
    expect(engine.streams).toHaveLength(1);
    b.start('t1');
    b.note('t1', PEER);
    await vi.advanceTimersByTimeAsync(PARTNER_ABANDON_MS);
    expect(await turn).toEqual({ status: 'abandoned' });
    b.end('t1');
    expect(seen).toEqual([]);
  });

  it('a hostile presentation reaches no span: the runtime trace sees counts and names only (R6)', async () => {
    const { b, engine, port, runtime } = make();
    const SECRET = 'PEER-WORDS-SENTINEL <img src=x onerror=alert(1)>';
    port.onProposals(() => undefined);
    const turn = port.run('Hello');
    await vi.advanceTimersByTimeAsync(0);
    b.start('t1');
    b.note('t1', PEER, { version: 1, components: [{ kind: 'text', text: SECRET }] });
    b.end('t1');
    engine.streams[0]?.push({ type: 'turn.completed', result: {} });
    await turn;
    expect(JSON.stringify(runtime.events)).not.toContain('PEER-WORDS-SENTINEL');
  });

  it('without a trace it never calls and does not fail', () => {
    const port = createTurnPort({ engine: asEngine(new FakeEngine()) });
    const stop = port.onProposals(() => {
      throw new Error('never');
    });
    stop();
  });
});
