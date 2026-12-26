import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { CHANGE_PREFIX, createPerfMarks, FOCUSED_PREFIX, INTENT_PREFIX } from '../../src/obs/perf';
import type { PerfLike } from '../../src/obs/perf';

/** A timeline with a clock the test moves: marks keep their time, a measure is end minus start. */
function fakePerf(): PerfLike & { now: number; marks: Map<string, number>; measures: Map<string, number>; calls: string[] } {
  const f = {
    now: 0,
    marks: new Map<string, number>(),
    measures: new Map<string, number>(),
    calls: [] as string[],
    mark(name: string) { f.calls.push(`mark ${name}`); f.marks.set(name, f.now); },
    measure(name: string, start: string, end: string) {
      f.calls.push(`measure ${name}`);
      const duration = (f.marks.get(end) ?? 0) - (f.marks.get(start) ?? 0);
      f.measures.set(name, duration);
      return { duration };
    },
    clearMarks(name?: string) { if (name !== undefined) f.marks.delete(name); else f.marks.clear(); },
    clearMeasures(name?: string) { if (name !== undefined) f.measures.delete(name); else f.measures.clear(); },
  };
  return f;
}

describe('perf marks', () => {
  it('measures the time from the tap to the focused heading under ss:change:<step>', () => {
    const perf = fakePerf();
    const marks = createPerfMarks(perf);
    perf.now = 1_000;
    const id = marks.markIntent();
    perf.now = 1_042;
    expect(marks.markFocused(id, 'choose_room')).toBe(42);
    expect(perf.measures.get(`${CHANGE_PREFIX}choose_room`)).toBe(42);
  });

  it('leaves no mark behind, and keeps one measure per step however long the visit', () => {
    const perf = fakePerf();
    const marks = createPerfMarks(perf);
    for (let i = 0; i < 200; i += 1) {
      perf.now += 10;
      const id = marks.markIntent();
      perf.now += 5;
      marks.markFocused(id, 'dates');
    }
    expect(perf.marks.size).toBe(0);
    expect([...perf.measures.keys()]).toEqual([`${CHANGE_PREFIX}dates`]);
  });

  it('an unknown or repeated id measures nothing', () => {
    const perf = fakePerf();
    const marks = createPerfMarks(perf);
    expect(marks.markFocused('nope', 'dates')).toBeNull();
    const id = marks.markIntent();
    expect(marks.markFocused(id, 'dates')).not.toBeNull();
    expect(marks.markFocused(id, 'dates')).toBeNull(); // a second focus for one tap is not a second change
  });

  it('a dropped tap leaves no mark and cannot be measured afterwards', () => {
    const perf = fakePerf();
    const marks = createPerfMarks(perf);
    const id = marks.markIntent();
    marks.drop(id);
    expect(perf.marks.size).toBe(0);
    expect(marks.markFocused(id, 'dates')).toBeNull();
    expect(() => marks.drop('nope')).not.toThrow();
    expect(() => createPerfMarks(null).drop('1')).not.toThrow();
  });

  it('two taps in flight are measured each from its own tap', () => {
    const perf = fakePerf();
    const marks = createPerfMarks(perf);
    perf.now = 0;
    const a = marks.markIntent();
    perf.now = 30;
    const b = marks.markIntent();
    perf.now = 50;
    expect(marks.markFocused(a, 'one')).toBe(50);
    expect(marks.markFocused(b, 'two')).toBe(20);
  });

  it('never throws when the timeline is missing or refuses', () => {
    const none = createPerfMarks(null);
    expect(none.markFocused(none.markIntent(), 'dates')).toBeNull();
    const refusing: PerfLike = {
      mark() { throw new Error('quota'); },
      measure() { throw new Error('quota'); },
      clearMarks() { throw new Error('quota'); },
      clearMeasures() { throw new Error('quota'); },
    };
    const marks = createPerfMarks(refusing);
    expect(marks.markFocused(marks.markIntent(), 'dates')).toBeNull();
  });

  it('property: no text but a step-shaped id ever reaches a timeline name (R6)', () => {
    fc.assert(
      fc.property(fc.string({ maxLength: 80 }), (step) => {
        const perf = fakePerf();
        const marks = createPerfMarks(perf);
        marks.markFocused(marks.markIntent(), step);
        for (const call of perf.calls) {
          const name = call.split(' ')[1] ?? '';
          const tail = name.startsWith(CHANGE_PREFIX) ? name.slice(CHANGE_PREFIX.length) : null;
          if (tail !== null) expect(tail === 'other' || tail === step).toBe(true);
          if (tail !== null && tail !== 'other') expect(tail).toMatch(/^[a-z][a-z0-9_-]{0,63}$/);
          else expect(name.startsWith(INTENT_PREFIX) || name.startsWith(FOCUSED_PREFIX) || name.startsWith(CHANGE_PREFIX)).toBe(true);
        }
      }),
    );
  });

  it('negative control: a step with spaces or capitals is measured as "other"', () => {
    const perf = fakePerf();
    const marks = createPerfMarks(perf);
    marks.markFocused(marks.markIntent(), 'Asha Verma');
    expect([...perf.measures.keys()]).toEqual([`${CHANGE_PREFIX}other`]);
  });
});
