// T-535 (performance.md 3.2): the words of the next screen are resolved while the page is idle, so the draw can read them. It must change nothing that is
// shown, never touch the network or a model, and be dropped by a newer screen or a stop. Three parts: the idle scheduler, the resolved words, the shell.
import { describe, expect, it, vi } from 'vitest';
import { makeTexts, type RenderEnv } from '../../src/compile/render/texts';
import { primeCopy, slotOf, type ResolvedCopy } from '../../src/compile/render/resolved-copy';
import { createDataStore } from '../../src/data/store';
import { createIdleWarm, type IdleHost } from '../../src/shell/idle-warm';
import { buildCopyTable } from '../../src/text/tables';
import type { CopyKey, CopyTableFile } from '../../src/types';
import { glossary } from '../text/glossary';
import { hotelCopyFile, makeSite } from './fake-site';

describe('the idle scheduler', () => {
  const host = (idle: boolean) => {
    const runs: (() => void)[] = [];
    const h = {
      setTimeout: vi.fn((run: () => void) => runs.push(run)),
      clearTimeout: vi.fn(),
      ...(idle ? { requestIdleCallback: vi.fn((run: () => void) => runs.push(run)), cancelIdleCallback: vi.fn() } : {}),
    };
    return { h: h as unknown as IdleHost & typeof h, runs };
  };

  it('uses requestIdleCallback when the browser has it, and the timer when it does not (Safari)', () => {
    const idle = host(true);
    createIdleWarm(idle.h).schedule(() => undefined);
    expect(idle.h.requestIdleCallback).toHaveBeenCalledTimes(1);
    expect(idle.h.setTimeout).not.toHaveBeenCalled();
    const timer = host(false);
    createIdleWarm(timer.h).schedule(() => undefined);
    expect(timer.h.setTimeout).toHaveBeenCalledTimes(1);
  });

  it('a newer job replaces the one that waits; cancel drops it; a job that ran is not cancelled again', () => {
    const { h, runs } = host(true);
    const warm = createIdleWarm(h);
    const first = vi.fn();
    const second = vi.fn();
    warm.schedule(first);
    warm.schedule(second);
    expect(h.cancelIdleCallback).toHaveBeenCalledTimes(1); // the first was withdrawn
    warm.cancel();
    expect(h.cancelIdleCallback).toHaveBeenCalledTimes(2);
    warm.schedule(second);
    runs.at(-1)?.();
    warm.cancel();
    expect(second).toHaveBeenCalledTimes(1);
    expect(first).not.toHaveBeenCalled();
    expect(h.cancelIdleCallback).toHaveBeenCalledTimes(2); // nothing waited
  });
});

describe('words resolved ahead of time', () => {
  const file = {
    meta: { locale: 'en-IN', version: 1 },
    'step.title': { text: 'Your stay' },
    'step.title.plain': { text: 'Your trip' },
    'field.nights.label': { text: 'Nights, up to ⟦N1⟧', params: ['maxNights'] },
  } as unknown as CopyTableFile;
  const built = buildCopyTable(file);
  if (!built.ok) throw new Error('fixture table must build');
  const table = built.table;
  const envOf = (over: Partial<RenderEnv> = {}): RenderEnv => ({ copy: table, glossary, locale: 'en-IN', data: createDataStore(), currencyOf: () => undefined, ...over });
  const k = (s: string): CopyKey => s as CopyKey;

  it('keeps only words with no placeholder, for each of original and plain', () => {
    const into: ResolvedCopy = new Map();
    primeCopy(into, table, glossary, 'en-IN', false, [k('step.title'), k('field.nights.label'), k('no.such.key')]);
    primeCopy(into, table, glossary, 'en-IN', true, [k('step.title')]);
    expect([...into.keys()].sort()).toEqual([slotOf('en-IN', false, k('step.title')), slotOf('en-IN', true, k('step.title'))].sort());
    expect(into.get(slotOf('en-IN', true, k('step.title')))).toBe('Your trip');
  });

  it('shows exactly the same words with or without them, and fills a slot the first time', () => {
    const into: ResolvedCopy = new Map();
    primeCopy(into, table, glossary, 'en-IN', false, [k('step.title')]);
    const without = makeTexts(envOf()).key(k('step.title'));
    expect(makeTexts(envOf({ resolved: into })).key(k('step.title'))).toBe(without);
    const cold: ResolvedCopy = new Map();
    expect(makeTexts(envOf({ resolved: cold })).key(k('step.title'))).toBe(without);
    expect(cold.size).toBe(1); // a miss resolves as before and is kept for the next draw
  });

  it('never reads a stored word for a key a model reworded, and never stores one with a placeholder', () => {
    const into: ResolvedCopy = new Map([[slotOf('en-IN', false, k('step.title')), 'STORED' as never]]);
    const texts = makeTexts(envOf({ resolved: into, model: () => 'Your visit' as never }));
    expect(texts.key(k('step.title'))).not.toBe('STORED');
    const data = createDataStore();
    data.put('quote' as never, { maxNights: 14 });
    makeTexts(envOf({ resolved: into, data })).key(k('field.nights.label'), { params: { N1: '$data.quote.maxNights' as never } });
    expect([...into.keys()].some((s) => s.endsWith('field.nights.label'))).toBe(false);
  });
});

describe('in the shell (hotel, large-simple, real screens)', () => {
  it('asks the surface to resolve the next screen\'s keys once a screen is on show, with the language and plain choice it was drawn in', async () => {
    const t = await makeSite({ mode: 'large-simple' });
    const prime = vi.fn();
    Object.assign(t.surface, { prime });
    const before = t.engine.streamCalls.length;
    await t.tap('$flow.continue', { checkIn: '2027-02-01', nights: 2 });
    // The warm job runs on a 0 ms timer where there is no requestIdleCallback (idle-warm.ts); Node fires that timer after at least 1 ms,
    // so under load it can come after two setImmediate turns. Wait for the call itself, not for a count of turns.
    await vi.waitFor(() => expect(prime).toHaveBeenCalled());
    const [keys, how] = prime.mock.calls[0] as [string[], { locale: string; plain: boolean }];
    expect(keys.length).toBeGreaterThan(0);
    expect(keys.every((key) => key in hotelCopyFile)).toBe(true); // the site's own keys, nothing a model wrote
    expect(how.plain).toBe(true);
    expect(typeof how.locale).toBe('string');
    expect(t.engine.streamCalls.length).toBe(before); // R2: nothing asked of a model
    t.site.stop();
  });
});
