import { describe, expect, it } from 'vitest';
import { createAnswer, type Piece } from '../../src/concierge/answer';
import type { RuntimeStreamEvent } from '../../src/ports/runtime-engine';
import { GARDEN, glossary } from './fixtures';

const delta = (text: string, visibility = 'user'): RuntimeStreamEvent =>
  ({ type: 'agent.output.delta', visibility, delta: text }) as unknown as RuntimeStreamEvent;
const tool = (data: unknown, kind = 'website'): RuntimeStreamEvent =>
  ({ type: 'tool.completed', tool: { name: 'website_get_room_details', kind }, resultPreview: JSON.stringify(data) }) as unknown as RuntimeStreamEvent;

function make(opts: { evidence?: unknown[]; allowed?: string[]; currency?: string } = {}) {
  return createAnswer({
    glossary,
    locale: 'en-IN',
    evidence: () => opts.evidence ?? [],
    maxEvidenceNodes: 5_000,
    allowed: () => opts.allowed ?? ['review'],
    ...(opts.currency === undefined ? {} : { currency: opts.currency }),
  });
}
const kinds = (pieces: readonly Piece[]): string[] => pieces.map((p) => (p.kind === 'sentence' ? p.text : p.kind === 'failed' ? `failed:${p.fault}` : `suggest:${p.id}`));

describe('createAnswer', () => {
  it('uses the tools this turn called as evidence', () => {
    const a = make();
    expect(a.push(tool(GARDEN))).toEqual([]);
    const got = [...a.push(delta('It costs 4500 a night. ')), ...a.push(delta('It costs 9999 a night. ')), ...a.finish({})];
    expect(kinds(got)).toEqual(['It costs 4500 a night.', 'failed:number']);
  });
  it('reads ids in a tool preview too, whole or cut short by the runtime', () => {
    const whole = make({ currency: 'INR' });
    whole.push(tool({ room: 'harbour', nightlyRate: 7200 }));
    expect(kinds([...whole.push(delta('The Harbour suite costs ₹7,200 per night.\n')), ...whole.finish({})])).toEqual(['The Harbour suite costs ₹7,200 per night.']);
    const cut = make({ currency: 'INR' });
    cut.push({ type: 'tool.completed', tool: { kind: 'website' }, resultPreview: '{"room":"harbour","nightlyRate":7200,"descript' } as unknown as RuntimeStreamEvent);
    expect(kinds([...cut.push(delta('The Harbour suite costs ₹7,200 per night.\n')), ...cut.finish({})])).toEqual(['The Harbour suite costs ₹7,200 per night.']);
    const other = make({ currency: 'INR' });
    other.push(tool({ room: 'harbour', nightlyRate: 7200 }));
    expect(kinds([...other.push(delta('The Garden room costs ₹7,200 per night.\n')), ...other.finish({})])).toEqual(['failed:name']);
  });
  it('counts only a website tool as evidence: a sub-agent, a peer or an unnamed tool is a claim to check', () => {
    for (const kind of ['agent', 'linked network', 'remote network', 'unknown', '']) {
      const a = make({ currency: 'INR' });
      a.push(tool({ room: 'harbour', nightlyRate: 7200 }, kind));
      expect(kinds([...a.push(delta('The Harbour suite costs ₹7,200 per night.\n')), ...a.finish({})]), kind).toEqual(['failed:name']);
    }
    const bare = make({ currency: 'INR' });
    bare.push({ type: 'tool.completed', resultPreview: '{"nightlyRate":7200}' } as unknown as RuntimeStreamEvent); // no tool info at all
    expect(kinds([...bare.push(delta('It costs ₹7,200 per night.\n')), ...bare.finish({})])).toEqual(['failed:number']);
  });
  it('shows a failed sentence as a failure, never its text', () => {
    const a = make({ evidence: [GARDEN] });
    const got = a.push(delta('The Garden room is 4600 per night. Next sentence here'));
    expect(JSON.stringify(got)).not.toContain('4600');
    expect(kinds([...got, ...a.finish({})])).toEqual(['failed:number', 'Next sentence here']);
  });
  it('ignores text from agents that are not the front desk', () => {
    const a = make();
    expect(a.push(delta('Internal note. ', 'developer'))).toEqual([]);
    expect(a.spoke).toBe(false);
  });
  it('offers a SUGGEST only for an allowed id, once', () => {
    const a = make({ allowed: ['review'] });
    expect(kinds(a.push(delta('Sure.\nSUGGEST: review\nSUGGEST: review\n')))).toEqual(['Sure.', 'suggest:review']);
    const b = make({ allowed: ['review'] });
    expect(kinds([...b.push(delta('Sure.\nSUGGEST: delete_everything\n')), ...b.finish({})])).toEqual(['Sure.']);
  });
  it('uses the result text only when nothing streamed', () => {
    const a = make({ evidence: [GARDEN] });
    expect(kinds(a.finish({ text: 'It is step-free.' }))).toEqual(['It is step-free.']);
    const b = make({ evidence: [GARDEN] });
    expect(b.push(delta('It is step-free. '))).toEqual([]); // the next sentence has not started: it may still go on
    expect(kinds(b.finish({ text: 'It is step-free.' }))).toEqual(['It is step-free.']); // once, from the stream
    const c = make();
    c.push(delta('Partial'));
    expect(kinds(c.finish({ text: 'Partial answer.' }))).toEqual(['Partial']); // streamed text wins, no duplicate
  });
  it('tells a busy provider from a broken one, from the error text alone', () => {
    const busy = make();
    busy.push({ type: 'turn.failed', error: 'The AI provider answered with an error (HTTP 429).' } as unknown as RuntimeStreamEvent);
    expect(busy.busy).toBe(true);
    const down = make();
    down.push({ type: 'turn.failed', error: 'Failed to fetch' } as unknown as RuntimeStreamEvent);
    expect(down.busy).toBe(false);
  });
  it("also reads the proxy's own 429 body, which the runtime shows as it is (no status in it)", () => {
    const proxy = make();
    proxy.push({ type: 'agent.failed', error: 'Questions are busy' } as unknown as RuntimeStreamEvent);
    expect(proxy.busy).toBe(true);
    const others = make();
    others.push({ type: 'turn.failed', error: 'Questions are unavailable right now; you can still book' } as unknown as RuntimeStreamEvent);
    others.push({ type: 'turn.failed', error: 'Too many requests' } as unknown as RuntimeStreamEvent);
    expect(others.busy).toBe(false);
  });
});
