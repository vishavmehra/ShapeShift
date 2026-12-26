// The owner's steps-and-words figures (audit.md 6B.1 F10), counted from the shipped plans and the site's copy.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { CopyKey, CopyTable, FlowGraph, ScreenPlan } from '../../core/src/types';
import { buildSite } from '../src/build';
import type { BuildSet } from '../src/build';
import { run } from '../src/cli';
import { debtOf, planWords, taskPath } from '../src/debt';
import type { Counted } from '../src/debt';
import { prepareSite } from '../src/build-deps';
import { plansFileOf } from '../src/plans-file';
import { loadSite } from '../src/site-files';
import { HOTEL, captureIo, cleanTempSites, tempSite } from './helpers';

vi.setConfig({ testTimeout: 120_000 });
afterAll(cleanTempSites);

const key = (k: string): CopyKey => k as CopyKey;
const TABLE: CopyTable = {
  meta: { locale: 'en-IN', version: 1 },
  entries: new Map([
    [key('a'), { text: 'Book a room' }],
    [key('a.plain'), { text: 'Book' }],
    [key('b'), { text: 'Up to \u27e6N1\u27e7 guests', params: ['max'] }],
  ]),
};
const plan = (nodes: ScreenPlan['nodes']): ScreenPlan => ({ v: 2, catalog: '0.2.0', step: 's' as never, class: 'C3' as never, nodes, moreDetails: [], source: 'shipped' });

describe('planWords', () => {
  it('counts the fixed words of the keys the nodes name, a placeholder as one, and the plain wording in the simple modes', () => {
    const p = plan([{ c: 'ss-heading', level: 1, text: key('a') }, { c: 'ss-text-block', text: key('b') }]);
    expect(planWords(p, TABLE, false)).toBe(3 + 4);
    expect(planWords(p, TABLE, true)).toBe(1 + 4);
  });

  it('a data binding and a key the table lacks add nothing', () => {
    const p = plan([{ c: 'ss-text-block', text: '$data.x.name' as never }, { c: 'ss-heading', level: 1, text: key('missing') }]);
    expect(planWords(p, TABLE, false)).toBe(0);
  });
});

describe('taskPath', () => {
  it('follows next from the first step and stops at a loop or the end', () => {
    const graph = {
      version: 1,
      flow: 'f',
      title_key: key('t'),
      steps: [
        { id: 'one', kind: 'info', next: 'two' },
        { id: 'two', kind: 'info', next: 'one' },
        { id: 'off', kind: 'info', next: 'one' },
      ],
    } as unknown as FlowGraph;
    expect(taskPath(graph).map((s) => s.id)).toEqual(['one', 'two']);
  });
});

describe('the hotel', () => {
  let set: BuildSet;
  let figures: ReturnType<typeof debtOf>;
  let again: (counted: Counted) => ReturnType<typeof debtOf>;
  let first = '';
  beforeAll(async () => {
    const site = await loadSite(HOTEL);
    const built = await buildSite(site);
    if (!built.ok) throw new Error('hotel must build');
    set = built.set;
    const prepared = prepareSite(site);
    const plans = plansFileOf(set, built.jobs);
    figures = debtOf(prepared.graph, prepared.copy, set, plans);
    again = (counted) => debtOf(prepared.graph, prepared.copy, set, plans, counted);
    first = taskPath(prepared.graph)[0]?.id as string;
  }, 120_000);

  it('has a row per mode, and the simpler modes take at least as many screens with fewer words on the busiest', () => {
    expect(figures.map((f) => f.mode)).toEqual(['lean', 'large-simple', 'one-step']);
    const [lean, large, one] = figures;
    if (lean === undefined || large === undefined || one === undefined) throw new Error('three rows');
    for (const f of figures) {
      expect(f.screens).toBeGreaterThan(0);
      expect(f.mostWords).toBeGreaterThan(0);
      expect(f.meanWords).toBeGreaterThan(0);
      expect(f.meanWords).toBeLessThanOrEqual(f.mostWords);
    }
    expect(lean.screens).toBeLessThanOrEqual(large.screens);
    expect(large.screens).toBeLessThanOrEqual(one.screens);
    expect(one.mostWords).toBeLessThanOrEqual(lean.mostWords);
  });

  it('a step the shell folds into another screen is not a screen of its own (the merged run counts once)', () => {
    const every = again(() => true);
    expect(every).toEqual(figures);
    expect(first).not.toBe('');
    const without = again((_mode, step) => step !== first);
    for (const row of without) {
      const before = figures.find((f) => f.mode === row.mode);
      expect(row.screens).toBeLessThan(before?.screens ?? 0);
    }
  });

  it('the report shows the section, and says so when the bodies are missing', async () => {
    const dir = tempSite();
    expect((await run(['build', dir, '--no-search'], {}, captureIo(), process.cwd())).valueOf()).toBe(0);
    expect(await run(['report', dir], {}, captureIo(), process.cwd())).toBe(0);
    const page = readFileSync(join(dir, 'attest', 'report', 'index.html'), 'utf8');
    expect(page).toContain('cap-debt');
    expect(page).toContain('Steps and words per screen');
    expect(page).not.toContain('plan bodies are missing');
    const bare = tempSite();
    const built = await buildSite(await loadSite(HOTEL));
    if (!built.ok) throw new Error('hotel must build');
    (await import('../src/files')).writeJson(join(bare, 'attest', 'build.json'), built.set);
    await run(['report', bare], {}, captureIo(), process.cwd());
    expect(readFileSync(join(bare, 'attest', 'report', 'index.html'), 'utf8')).toContain('plan bodies are missing');
  });
});
