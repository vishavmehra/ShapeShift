// Plan cache (architecture §6; config §8 PLAN_CACHE_DAYS, §10D PLAN_CACHE_MAX_ENTRIES) and the
// catalog view read from catalog.schema.json.
import { readFileSync } from 'node:fs';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { PLAN_CACHE_DAYS, PLAN_CACHE_MAX_ENTRIES } from '../../src/config/thresholds';
import { createPlanCache, planKey } from '../../src/layout/cache';
import { catalogViewFromSchema } from '../../src/layout/catalog-view';
import { solve } from '../../src/layout/solver';
import type { SolveInput, Solved } from '../../src/layout/spec';
import { FULL_CATALOG, catalogOf, derivedFor, field, stepOf } from './fixtures';

const base = (): SolveInput => ({
  step: stepOf([field(0, 'text'), field(1, 'choice', 5)]),
  derived: derivedFor('large-simple', 240),
  catalog: FULL_CATALOG,
  viewportHeightPx: 800,
});
const solved = (i: SolveInput): Solved => {
  const r = solve(i);
  if (!r.ok) throw new Error(r.reason);
  return r.value;
};
const DAY = 24 * 60 * 60 * 1000;

describe('planKey', () => {
  it('is canonical: equal inputs, any property order, any component order, same key', () => {
    const a = base();
    const reordered: SolveInput = {
      viewportHeightPx: a.viewportHeightPx,
      catalog: { ...a.catalog, components: new Set([...a.catalog.components].reverse()) },
      derived: a.derived,
      step: a.step,
    };
    expect(planKey(reordered)).toBe(planKey(a));
    expect(planKey(structuredClone(a))).toBe(planKey(a));
  });

  it('ignores `source` and changes with anything the solver reads', () => {
    const a = base();
    expect(planKey({ ...a, source: 'shipped' })).toBe(planKey(a));
    const other = [
      { ...a, viewportHeightPx: 801 },
      { ...a, derived: derivedFor('large-simple', 900) }, // another b bin
      { ...a, derived: derivedFor('large-simple', 240, 0.04, 700) }, // another a bin
      { ...a, derived: derivedFor('one-step', 240) },
      { ...a, catalog: { ...a.catalog, version: '0.5.0' } },
      { ...a, catalog: catalogOf('ss-heading', 'ss-button', 'ss-text') },
      { ...a, step: stepOf([field(0, 'text')]) },
    ];
    for (const o of other) expect(planKey(o)).not.toBe(planKey(a));
  });

  it('keys lean (no chunk limit, null) without throwing', () => {
    const lean = { ...base(), derived: derivedFor('keyboard-fast', 100) };
    expect(planKey(lean)).toContain('"chunkLimit":null');
  });

  it('holds no raw ability value: only bin numbers (R6, S3-13)', () => {
    const rawDigits = (x: number): string => String(x);
    fc.assert(
      fc.property(
        fc.double({ min: 1, max: 2000, noNaN: true }),
        fc.double({ min: 1, max: 2000, noNaN: true }),
        fc.double({ min: 0.001, max: 0.999, noNaN: true }),
        (b, a, e) => {
          const key = planKey({ ...base(), derived: derivedFor('large-simple', b, e, a) });
          for (const raw of [a, b, e]) {
            // Only values with 4+ characters can be told apart from a bin number by their text.
            if (rawDigits(raw).length >= 4) expect(key).not.toContain(rawDigits(raw));
          }
          expect(key).not.toContain('fitts');
          expect(key).not.toContain('errorRate');
          expect(key).toMatch(/"aBin":\d+/);
          expect(key).toMatch(/"bBin":\d+/);
        },
      ),
      { numRuns: 500 },
    );
  });

  it('holds no other profile-derived token (locale, contrast, motion, text scale)', () => {
    const key = planKey({ ...base(), derived: derivedFor('large-simple-hi', 240) });
    for (const word of ['locale', 'hi-IN', 'contrast', 'motion', 'textScale', 'dir']) expect(key).not.toContain(word);
  });

  it('abilities in one bin share a key and a plan; abilities in different bins do not', () => {
    const a = { ...base(), derived: derivedFor('large-simple', 600) };
    const sameBin = { ...base(), derived: derivedFor('large-simple', 640) };
    const otherBin = { ...base(), derived: derivedFor('large-simple', 900) };
    expect(planKey(sameBin)).toBe(planKey(a));
    expect(solved(sameBin)).toEqual(solved(a));
    expect(planKey(otherBin)).not.toBe(planKey(a));
  });

  it('a cache hit is exactly what solve returns for any ability that maps to the key', () => {
    fc.assert(
      fc.property(fc.double({ min: 0, max: 2000, noNaN: true }), fc.double({ min: 0, max: 2000, noNaN: true }), (b1, b2) => {
        const x = { ...base(), derived: derivedFor('large-simple', b1) };
        const y = { ...base(), derived: derivedFor('large-simple', b2) };
        if (planKey(x) === planKey(y)) expect(solved(y)).toEqual(solved(x));
      }),
      { numRuns: 500 },
    );
  });

  it('never throws for any pointer ability', () => {
    fc.assert(
      fc.property(fc.double({ min: 0, max: 2000, noNaN: true }), fc.double({ min: 0, max: 1, noNaN: true }), (b, e) => {
        expect(planKey({ ...base(), derived: derivedFor(undefined, b, e) })).not.toBe('');
      }),
    );
  });
});

describe('createPlanCache', () => {
  it('returns the stored plans marked as cache', () => {
    const cache = createPlanCache(() => 0);
    const s = solved(base());
    cache.set('k', s);
    const got = cache.get('k');
    expect(got?.plans.map((p) => p.source)).toEqual(s.plans.map(() => 'cache'));
    expect(got?.plans.map((p) => ({ ...p, source: 'live' }))).toEqual(s.plans);
    expect(cache.get('missing')).toBeUndefined();
  });

  it('expires after PLAN_CACHE_DAYS', () => {
    let t = 0;
    const cache = createPlanCache(() => t);
    cache.set('k', solved(base()));
    t = PLAN_CACHE_DAYS * DAY - 1;
    expect(cache.get('k')).toBeDefined();
    t = PLAN_CACHE_DAYS * DAY;
    expect(cache.get('k')).toBeUndefined();
    expect(cache.size).toBe(0);
  });

  it('keeps at most PLAN_CACHE_MAX_ENTRIES, dropping the oldest', () => {
    const cache = createPlanCache(() => 0);
    const s = solved(base());
    for (let i = 0; i <= PLAN_CACHE_MAX_ENTRIES; i++) cache.set(`k${i}`, s);
    expect(cache.size).toBe(PLAN_CACHE_MAX_ENTRIES);
    expect(cache.get('k0')).toBeUndefined();
    expect(cache.get(`k${PLAN_CACHE_MAX_ENTRIES}`)).toBeDefined();
  });

  it('clear() forgets every entry, so Forget me leaves no plan from one visitor\'s look for the next', () => {
    const cache = createPlanCache(() => 0);
    const s = solved(base());
    cache.set('a', s);
    cache.set('b', s);
    cache.clear();
    expect(cache.size).toBe(0);
    expect(cache.get('a')).toBeUndefined();
    expect(cache.get('b')).toBeUndefined();
    cache.set('c', s); // and it is usable again
    expect(cache.get('c')).toBeDefined();
  });

  it('wired to the wiper: Forget me empties it along with the vault', async () => {
    const { createWiper } = await import('../../src/controller/wipe');
    const cache = createPlanCache(() => 0);
    cache.set('k', solved(base()));
    createWiper({ clear: [() => cache.clear()] })();
    expect(cache.size).toBe(0);
  });
});

describe('catalogViewFromSchema', () => {
  const def = (c: string) => ({ type: 'object', properties: { c: { const: c } } });
  const mini = {
    $defs: { catalogVersion: { const: '2.5.0' }, copyKey: { type: 'string' }, 'ss-heading': def('ss-heading'), 'ss-button': def('ss-button') },
  };

  it('lists exactly the components the schema defines, with the version', () => {
    const view = catalogViewFromSchema(mini);
    expect([...view.components].sort()).toEqual(['ss-button', 'ss-heading']);
    expect(view.version).toBe('2.5.0');
  });

  it('reads the real catalog schema: at least heading, button and status, with a semver version', () => {
    const real: unknown = JSON.parse(readFileSync(new URL('../../schemas/catalog.schema.json', import.meta.url), 'utf8'));
    const view = catalogViewFromSchema(real);
    for (const c of ['ss-heading', 'ss-button', 'ss-status'] as const) expect(view.components.has(c)).toBe(true);
    expect(view.version).toMatch(/^\d+\.\d+\.\d+$/);
  });

  it('gives an empty view for anything that is not a catalog schema', () => {
    for (const bad of [undefined, null, 5, 'x', [], {}, { $defs: 5 }, { $defs: { a: def('div') } }]) {
      expect(catalogViewFromSchema(bad).components.size).toBe(0);
    }
  });

  it('feeds the solver: a heading-and-button-only catalog cannot lay out a date field', () => {
    const view = catalogViewFromSchema(mini);
    const r = solve({ ...base(), step: stepOf([field(0, 'date')]), catalog: view });
    expect(r).toEqual({ ok: false, reason: 'no-component', detail: 'ss-date' });
    expect(solve({ ...base(), step: stepOf([]), catalog: view }).ok).toBe(true);
  });
});
