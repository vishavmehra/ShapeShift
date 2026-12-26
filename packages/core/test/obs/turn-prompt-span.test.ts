// T-645 (prompts.md 1.2): the ss.turn span carries the front agent's prompt label ("concierge v3"), a name and a version and never the
// prompt's words. The label passes only when the site's own registry holds it, so a sentence cannot reach the bus (S3-12, R6).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createSpans } from '../../src/obs/spans';
import { createTurnPort } from '../../src/ports/turn-port';
import { asEngine, FakeEngine, FakeTrace } from '../ports/fake-engine';

const LABEL = 'concierge v3';
const registry = { prompts: new Set([LABEL]) };
const started = (trace: FakeTrace): Record<string, unknown> | undefined => trace.events.find((e) => e.phase === 'start' && e.kind === 'ss.turn');

describe('ss.turn prompt label (spans)', () => {
  it('a label the registry holds is carried', () => {
    const trace = new FakeTrace();
    createSpans(trace, registry).start('ss.turn', { prompt: LABEL }).end({ outcome: 'completed' });
    expect(started(trace)?.prompt).toBe(LABEL);
  });

  it('no registry, or a label it does not hold (a sentence, an injection, empty), is dropped and the span still ends', () => {
    for (const [known, label] of [[{}, LABEL], [registry, 'a sentence about the guest v1'], [registry, 'concierge v3; drop'], [registry, '']] as const) {
      const trace = new FakeTrace();
      createSpans(trace, known).start('ss.turn', { prompt: label }).end({ outcome: 'failed' });
      expect(JSON.stringify(trace.events)).not.toContain('prompt');
      expect(trace.events.some((e) => e.phase === 'end' && e.outcome === 'failed')).toBe(true);
    }
  });

  it('prompt is allowed on ss.turn only', () => {
    const trace = new FakeTrace();
    const spans = createSpans(trace, { ...registry, steps: new Set(['s']), actions: new Set(['a']) });
    spans.start('ss.screen', { step: 's', prompt: LABEL } as never).end();
    spans.start('ss.action', { action: 'a', prompt: LABEL } as never).end();
    expect(JSON.stringify(trace.events)).not.toContain('prompt');
  });
});

describe('ss.turn prompt label (turn port)', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  async function turn(prompt: string | undefined, end: 'turn.completed' | 'turn.failed'): Promise<FakeTrace> {
    const trace = new FakeTrace();
    const engine = new FakeEngine();
    const port = createTurnPort({ engine: asEngine(engine), spans: createSpans(trace, registry), ...(prompt === undefined ? {} : { prompt }) });
    const done = port.run('a question the visitor typed');
    await vi.advanceTimersByTimeAsync(0);
    engine.streams.at(-1)?.push({ type: end });
    await done;
    return trace;
  }

  it('the started span carries the label for each way a turn ends, and the visitor text never reaches the bus', async () => {
    for (const end of ['turn.completed', 'turn.failed'] as const) {
      const trace = await turn(LABEL, end);
      expect(started(trace)?.prompt).toBe(LABEL);
      expect(JSON.stringify(trace.events)).not.toContain('typed');
    }
  });

  it('abandoned: the label is still on the span', async () => {
    const trace = new FakeTrace();
    const engine = new FakeEngine();
    const port = createTurnPort({ engine: asEngine(engine), spans: createSpans(trace, registry), prompt: LABEL });
    const done = port.run('q');
    await vi.advanceTimersByTimeAsync(0);
    port.abandon();
    await done;
    expect(started(trace)?.prompt).toBe(LABEL);
    expect(trace.events.some((e) => e.phase === 'end' && e.outcome === 'abandoned')).toBe(true);
  });

  it('without the option the span has no prompt', async () => {
    expect(started(await turn(undefined, 'turn.completed'))?.prompt).toBeUndefined();
  });
});
