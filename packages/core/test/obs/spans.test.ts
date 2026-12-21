import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { createSpans, NO_SPANS, SPAN_ATTRS } from '../../src/obs/spans';
import { FakeTrace } from '../ports/fake-engine';

describe('spans carry names and timings only', () => {
  it('emits ss.* kinds with the allowed attributes, and the bus adds the duration', () => {
    const trace = new FakeTrace();
    const spans = createSpans(trace);
    const s = spans.start('ss.action', { action: 'book_room', effect: 'irreversible' });
    s.end({ outcome: 'succeeded' });
    spans.note('ss.fallback', { tier: 'runtime-default', reason: 'confirm_presenter_error' });
    expect(trace.events).toEqual([
      { phase: 'start', id: 's0', kind: 'ss.action', action: 'book_room', effect: 'irreversible' },
      { phase: 'end', id: 's0', kind: 'ss.action', action: 'book_room', effect: 'irreversible', outcome: 'succeeded', durationMs: 1 },
      { phase: 'note', kind: 'ss.fallback', tier: 'runtime-default', reason: 'confirm_presenter_error' },
    ]);
  });

  it('every span name starts with ss.', () => {
    expect(Object.keys(SPAN_ATTRS).every((k) => k.startsWith('ss.'))).toBe(true);
  });

  it('drops attributes that are not on the span\'s allow-list (arguments, text, profile, ability)', () => {
    const trace = new FakeTrace();
    const spans = createSpans(trace);
    spans.start('ss.action', {
      action: 'book_room', arguments: { name: 'Ada' }, text: 'hello', profile: 'p', fittsA: 200,
    } as never).end();
    expect(JSON.stringify(trace.events)).not.toMatch(/Ada|hello|fittsA|profile/);
    expect(trace.events[0]).toEqual({ phase: 'start', id: 's0', kind: 'ss.action', action: 'book_room' });
  });

  it('property: a string value passes only if it is identifier-shaped', () => {
    fc.assert(
      fc.property(fc.string({ maxLength: 120 }), (value) => {
        const trace = new FakeTrace();
        createSpans(trace).note('ss.screen', { step: value });
        const kept = 'step' in (trace.events[0] ?? {});
        expect(kept).toBe(/^[\w.:-]{1,64}$/.test(value));
      }),
    );
  });

  it('sentences, e-mail addresses and long strings cannot pass', () => {
    const trace = new FakeTrace();
    const spans = createSpans(trace);
    for (const v of ['Ada Lovelace', 'ada@example.test', 'I need a quiet room', 'x'.repeat(65), '']) {
      spans.note('ss.turn', { alias: v });
    }
    expect(trace.events.every((e) => !('alias' in e))).toBe(true);
  });

  it('numbers must be finite; booleans pass', () => {
    const trace = new FakeTrace();
    const spans = createSpans(trace);
    spans.note('ss.audit', { violations: Number.NaN });
    spans.note('ss.audit', { violations: Number.POSITIVE_INFINITY });
    spans.note('ss.audit', { violations: 0 });
    spans.note('ss.screen', { source: true });
    expect(trace.events.map((e) => e['violations'] ?? e['source'])).toEqual([undefined, undefined, 0, true]);
  });

  it('is a no-op without a usable trace, and drops trace errors silently', () => {
    expect(createSpans(undefined)).toBe(NO_SPANS);
    expect(createSpans({})).toBe(NO_SPANS);
    const angry = {
      start: () => { throw new Error('bus down'); },
      end: () => { throw new Error('bus down'); },
      note: () => { throw new Error('bus down'); },
    };
    const spans = createSpans(angry);
    expect(() => {
      spans.start('ss.turn').end({ outcome: 'completed' });
      spans.note('ss.fallback', { tier: 'x' });
    }).not.toThrow();
  });
});
