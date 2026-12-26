import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { createSpans, NO_SPANS, SPAN_ATTRS, SPAN_VALUES } from '../../src/obs/spans';
import { DIRECT_ERROR_CODES } from '../../src/ports/direct-action-port';
import { CLASS_IDS } from '../../src/types/derived';
import { RUNTIME_RECEIPT_STATUSES } from '../../src/types/receipt';
import { PLAN_SOURCES } from '../../src/types/screen-plan';
import { FakeTrace } from '../ports/fake-engine';

describe('spans carry names and timings only', () => {
  it('emits ss.* kinds with the allowed attributes, and the bus adds the duration', () => {
    const trace = new FakeTrace();
    const spans = createSpans(trace, { actions: new Set(['book_room']) });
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
    const spans = createSpans(trace, { actions: new Set(['book_room']) });
    spans.start('ss.action', {
      action: 'book_room', arguments: { name: 'Ada' }, text: 'hello', profile: 'p', fittsA: 200,
    } as never).end();
    expect(JSON.stringify(trace.events)).not.toMatch(/Ada|hello|fittsA|profile/);
    expect(trace.events[0]).toEqual({ phase: 'start', id: 's0', kind: 'ss.action', action: 'book_room' });
  });

  describe('S3-12: every attribute is checked against a closed set', () => {
    const emit = (name: Parameters<ReturnType<typeof createSpans>['note']>[0], attrs: object, known = {}) => {
      const trace = new FakeTrace();
      createSpans(trace, known).note(name, attrs as never);
      return trace.events[0] ?? {};
    };
    const kept = (name: Parameters<typeof emit>[0], key: string, v: unknown, known = {}) =>
      key in emit(name, { [key]: v }, known);

    it.each([
      ['ss.screen', 'class', ['C1', 'C7', 'C10']],
      ['ss.screen', 'source', ['shipped', 'cache', 'live']],
      ['ss.action', 'effect', ['read', 'write', 'irreversible']],
      ['ss.action', 'outcome', ['succeeded', 'unknown', 'not_started', 'cancelled', 'error', 'CONFIRM_BYPASSED']],
      ['ss.turn', 'outcome', ['completed', 'failed', 'abandoned']],
      ['ss.turn', 'alias', ['ss-concierge']],
      ['ss.fallback', 'tier', ['runtime-default', 'consent', 'guard', 'model-integrity']],
      ['ss.fallback', 'reason', ['confirm_presenter_error', 'request_too_long', 'confirm_bypassed', 'foreign_origin', 'stale_turn']],
      ['ss.audit', 'planHash', ['a'.repeat(64)]],
    ] as const)('%s.%s keeps members of its set', (name, key, members) => {
      for (const m of members) expect(kept(name, key, m)).toBe(true);
    });

    // A preset id, a digit string, a one-word name and an e-mail look "identifier-shaped" and used to pass.
    const imposters = ['hands-free-head', 'large-simple', 'lean', '5551234567', 'Ada', 'ada@example.test',
      'I need a quiet room', 'x'.repeat(65), '', 'c1', 'C11', 'C0'];
    it.each([
      ['ss.screen', 'class'], ['ss.screen', 'source'], ['ss.screen', 'step'],
      ['ss.action', 'action'], ['ss.action', 'effect'], ['ss.action', 'outcome'],
      ['ss.turn', 'alias'], ['ss.turn', 'outcome'],
      ['ss.fallback', 'tier'], ['ss.fallback', 'reason'], ['ss.audit', 'planHash'],
    ] as const)('%s.%s drops presets, digits, names and sentences', (name, key) => {
      for (const v of imposters) expect(kept(name, key, v)).toBe(false);
    });

    it('planHash must be a full 64-digit hash, so a 10-digit number or a short hex string cannot pass', () => {
      for (const v of ['5551234567', 'deadbeef', 'a'.repeat(63), 'a'.repeat(65), 'g'.repeat(64)]) {
        expect(kept('ss.audit', 'planHash', v)).toBe(false);
      }
    });

    it('action passes only when it is a registered name; step only when the flow knows it', () => {
      const known = { actions: new Set(['book_room']), steps: new Set(['s-dates']) };
      expect(kept('ss.action', 'action', 'book_room', known)).toBe(true);
      expect(kept('ss.action', 'action', 'Ada', known)).toBe(false);
      expect(kept('ss.action', 'action', '5551234567', known)).toBe(false);
      expect(kept('ss.screen', 'step', 's-dates', known)).toBe(true);
      expect(kept('ss.screen', 'step', 'hands-free-head', known)).toBe(false);
      // fail closed: with no registry nothing passes
      expect(kept('ss.action', 'action', 'book_room')).toBe(false);
      expect(kept('ss.screen', 'step', 's-dates')).toBe(false);
    });

    it('property: an arbitrary string is kept iff it is in the closed set', () => {
      fc.assert(
        fc.property(fc.string({ maxLength: 80 }), fc.constantFrom('tier', 'reason', 'outcome', 'class'), (v, key) => {
          const name = key === 'class' ? 'ss.screen' : key === 'outcome' ? 'ss.turn' : 'ss.fallback';
          const inSet: Record<string, readonly string[]> = {
            tier: SPAN_VALUES.tier, reason: SPAN_VALUES.reason, outcome: SPAN_VALUES.outcome, class: SPAN_VALUES.class,
          };
          expect(kept(name, key, v)).toBe((inSet[key] ?? []).includes(v));
        }),
      );
    });

    it('the closed sets cover what the ports actually emit', () => {
      for (const code of Object.values(DIRECT_ERROR_CODES)) expect(SPAN_VALUES.outcome).toContain(code);
      for (const status of [...RUNTIME_RECEIPT_STATUSES, 'error']) expect(SPAN_VALUES.outcome).toContain(status);
      for (const c of CLASS_IDS) expect(SPAN_VALUES.class).toContain(c);
      for (const p of PLAN_SOURCES) expect(SPAN_VALUES.source).toContain(p);
    });

    it('numbers must be non-negative safe integers and only on number attributes', () => {
      for (const v of [Number.NaN, Number.POSITIVE_INFINITY, -1, 1.5, Number.MAX_SAFE_INTEGER + 1]) {
        expect(kept('ss.audit', 'violations', v)).toBe(false);
      }
      expect(kept('ss.audit', 'violations', 0)).toBe(true);
      expect(kept('ss.turn', 'tokensIn', 1200)).toBe(true);
      expect(kept('ss.turn', 'tokensIn', '1200')).toBe(false);
      expect(kept('ss.screen', 'class', 5551234567)).toBe(false); // a number is not a name
      expect(kept('ss.screen', 'source', true)).toBe(false);
      expect(kept('ss.audit', 'violations', true)).toBe(false);
    });
  });

  it('T-161: the model-integrity note keeps its tier and nothing a loader could add (file name, hash)', () => {
    const trace = new FakeTrace();
    createSpans(trace).note('ss.fallback', { tier: 'model-integrity', reason: 'moonshine-tiny.onnx', file: 'sha256-ab12' } as never);
    expect(trace.events).toEqual([{ phase: 'note', kind: 'ss.fallback', tier: 'model-integrity' }]);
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
