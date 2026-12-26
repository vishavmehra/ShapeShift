// The perf extension: a screen change is measured from the screen starting to the new screen committed, under
// `ss:change:<step>`, and no content reaches a mark name (R6).
import fc from 'fast-check';
import { afterEach, describe, expect, it } from 'vitest';
import { CHANGE_PREFIX, createPerfMarks, FOCUSED_PREFIX, INTENT_PREFIX } from '../../../src/obs/perf';
import type { PerfLike } from '../../../src/obs/perf';
import { registerExtension, screenShown, screenStarting, startExtensions } from '../../../src/shell/extensions';
import type { BootContext, ScreenShown } from '../../../src/shell/extensions';
import { createPerfExtension, perfExtension } from '../../../src/shell/ext/perf';

/** A timeline with a clock the test moves; every name ever marked or measured is kept in `names`. */
function fakePerf() {
  const f = {
    now: 0,
    marks: new Map<string, number>(),
    measures: new Map<string, number>(),
    names: [] as string[],
    mark(name: string) { f.names.push(name); f.marks.set(name, f.now); },
    measure(name: string, start: string, end: string) {
      f.names.push(name);
      const duration = (f.marks.get(end) ?? 0) - (f.marks.get(start) ?? 0);
      f.measures.set(name, duration);
      return { duration };
    },
    clearMarks(name?: string) { if (name !== undefined) f.marks.delete(name); else f.marks.clear(); },
    clearMeasures(name?: string) { if (name !== undefined) f.measures.delete(name); else f.measures.clear(); },
  };
  return f satisfies PerfLike & Record<string, unknown>;
}
const shown = (step: string): ScreenShown => ({ step, mode: 'lean', locale: 'en-IN', root: {} as HTMLElement, plan: {} as never, source: { lines: () => [] } });
const setup = () => {
  const perf = fakePerf();
  const ext = createPerfExtension(createPerfMarks(perf));
  return { perf, start: () => ext.onScreenStart?.(), done: (step: string) => ext.onScreen?.(shown(step)), ext };
};

describe('perfExtension', () => {
  it('measures the time from the screen starting to the new screen committed, under ss:change:<step>', () => {
    const { perf, start, done } = setup();
    perf.now = 500;
    start();
    perf.now = 548;
    done('choose_room');
    expect(perf.measures.get(`${CHANGE_PREFIX}choose_room`)).toBe(48);
    expect(perf.marks.size).toBe(0);
  });

  it('a screen that was dropped leaves no mark behind and the next one is measured from its own start', () => {
    const { perf, start, done } = setup();
    perf.now = 100;
    start(); // never committed: stale
    perf.now = 200;
    start();
    perf.now = 230;
    done('dates');
    expect(perf.measures.get(`${CHANGE_PREFIX}dates`)).toBe(30);
    expect(perf.marks.size).toBe(0);
  });

  it('a screen committed without a start (the extension was registered late) is not measured and does not throw', () => {
    const { perf, done } = setup();
    expect(() => done('dates')).not.toThrow();
    expect(perf.names).toEqual([]);
  });

  it('one screen end measures one change: a second end for the same start measures nothing', () => {
    const { perf, start, done } = setup();
    start();
    done('dates');
    perf.names.length = 0;
    done('dates');
    expect(perf.names).toEqual([]);
  });

  it('stopping the site removes the mark of a screen that was still being built', () => {
    const { perf, start, ext } = setup();
    start();
    expect(perf.marks.size).toBe(1);
    const stop = ext.onBoot?.({} as BootContext);
    expect(typeof stop).toBe('function');
    (stop as () => void)();
    expect(perf.marks.size).toBe(0);
  });

  it('whatever the step is, every name is ss:intent:<n>, ss:focused:<n> or ss:change:<step id or other> (R6)', () => {
    fc.assert(
      fc.property(fc.array(fc.string({ maxLength: 40 }), { minLength: 1, maxLength: 12 }), (steps) => {
        const { perf, start, done } = setup();
        for (const step of steps) {
          start();
          done(step);
        }
        const ok = new RegExp(`^(${INTENT_PREFIX}\\d+|${FOCUSED_PREFIX}\\d+|${CHANGE_PREFIX}([a-z][a-z0-9_-]{0,63}|other))$`);
        expect(perf.names.every((n) => ok.test(n))).toBe(true);
        expect(perf.marks.size).toBe(0);
      }),
    );
  });

  it('through the shell: registered, screenStarting and screenShown drive the marks; an unregistered one hears nothing', () => {
    const perf = fakePerf();
    const off = registerExtension(createPerfExtension(createPerfMarks(perf)));
    perf.now = 10;
    screenStarting();
    perf.now = 25;
    screenShown(shown('review'));
    expect(perf.measures.get(`${CHANGE_PREFIX}review`)).toBe(15);
    off();
    perf.names.length = 0;
    screenStarting();
    screenShown(shown('review'));
    expect(perf.names).toEqual([]);
  });
});

describe('the shipped extension', () => {
  const stops: (() => void)[] = [];
  afterEach(() => stops.splice(0).forEach((stop) => stop()));

  it('is a plain extension: it adds no controls, takes no intent and never touches the root', () => {
    expect(perfExtension.headerControls).toBeUndefined();
    expect(perfExtension.footerControls).toBeUndefined();
    expect(perfExtension.onIntent).toBeUndefined();
    expect(perfExtension.onDialog).toBeUndefined();
  });

  it('survives a timeline that refuses (no Performance API): the screen change is unaffected', () => {
    const marks = createPerfMarks(null);
    stops.push(registerExtension(createPerfExtension(marks)));
    expect(() => {
      screenStarting();
      screenShown(shown('dates'));
      startExtensions({ root: { ownerDocument: { createElement: () => ({ setAttribute() {}, append() {}, remove() {} }) }, before() {}, after() {} } } as unknown as BootContext)();
    }).not.toThrow();
  });
});
