// The seeded MAP-Elites layout search (technical-doc 5.4): deterministic per seed, every shipped page passes the
// core gate again from the output, every niche the docs name is served, and a refusal is real.
import fc from 'fast-check';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { checkPlan } from '../../core/src/compile/check-plan';
import { planHash } from '../../core/src/compile/plan-hash';
import { originalFields } from '../../core/src/flow/original-fields';
import { planContextFor } from '../../core/src/shell/plan-context';
import type { CopyKey, FlowStep, ScreenPlan, StepId } from '../../core/src/types';
import { buildSite } from '../src/build';
import type { BuildSet } from '../src/build';
import { prepareSite } from '../src/build-deps';
import { run } from '../src/cli';
import { REFERENCE_VIEWPORTS } from '../src/config';
import { jsonText } from '../src/files';
import { holdVariants } from '../src/hold-variants';
import { runSearch, candidatesFor } from '../src/search/archive';
import type { Verdict } from '../src/search/archive';
import { excessMs } from '../src/agents/evaluate';
import { AGENTS, LAYOUT_GROUPS, SEARCH } from '../src/search/config';
import type { Genome } from '../src/search/genome';
import { kBinOf } from '../src/search/genome';
import { mutate } from '../src/search/mutate';
import { rngFor } from '../src/search/rng';
import { searchViewport, visitorOf } from '../src/search/run';
import { searchedScreens } from '../src/search/screen-kit';
import { loadSite } from '../src/site-files';
import type { SiteInputs } from '../src/site-files';
import { HOTEL, captureIo, cleanTempSites, tempSite } from './helpers';

vi.setConfig({ testTimeout: 180_000 });

const EVALS = SEARCH.evalsRange[0];
const CLASSES = ['C1', 'C2', 'C3', 'C4', 'C5', 'C6', 'C7', 'C10'];
/**
 * The steps the search varies for each class: the screens core's modeScreens gives that class's mode, a plain screen or a merged run (screen-kit.ts).
 * Lean puts the room, its details and the guest's details on one page that the solver composes (D-156), so those three are not searched for lean.
 * A mode that shows a write on its own screen (one step at a time) has that step searched too.
 */
function searchedBy(): Map<string, Set<string>> {
  const deps = prepareSite(site).depsFor(REFERENCE_VIEWPORTS[0] ?? { height: 844 });
  const ctx = { graph: deps.graph, actions: deps.contracts, ...(deps.spec ? { copy: deps.spec } : {}), hasCopy: (k: CopyKey): boolean => deps.copy.entries.has(k) };
  const out = new Map<string, Set<string>>();
  for (const classId of CLASSES) {
    const group = LAYOUT_GROUPS.find((g) => (g.classes as readonly string[]).includes(classId));
    if (group === undefined) throw new Error(`no layout group for ${classId}`);
    const got = searchedScreens(ctx, visitorOf(group, 1));
    if (!got.ok) throw new Error(got.errors.map((e) => e.detail).join('; '));
    out.set(classId, new Set(got.byStep.keys()));
  }
  return out;
}

let site: SiteInputs;
let setA: BuildSet;
let setC: BuildSet;
let textA = '';
let textB = '';
beforeAll(async () => {
  site = await loadSite(HOTEL);
  const make = async (seed: number): Promise<{ set: BuildSet; text: string }> => {
    const out = await buildSite(site, undefined, { search: { seed, evalsPerStep: EVALS } });
    if (!out.ok) throw new Error('hotel must build');
    expect(out.seedFailures).toEqual([]);
    return { set: out.set, text: jsonText(out.set) };
  };
  ({ set: setA, text: textA } = await make(11));
  ({ text: textB } = await make(11));
  setC = (await make(12)).set;
}, 600_000);

describe('determinism', () => {
  it('the same seed gives a byte-identical build set; the seed and evals are recorded', () => {
    expect(textB).toBe(textA);
    expect(setA.search).toMatchObject({ seed: 11, evalsPerStep: EVALS, rejected: [] });
  });

  it('another seed is recorded as such (and the files differ by at least that)', () => {
    expect(setC.search?.seed).toBe(12);
    expect(jsonText(setC)).not.toBe(textA);
  });

  it('the search runs on after the mode plans: every mode plan is in the set, and nothing is lost', async () => {
    const base = await buildSite(site);
    if (!base.ok) throw new Error('hotel must build');
    const have = new Set(setA.plans.map((p) => p.planHash));
    for (const p of base.set.plans) expect(have.has(p.planHash), `${p.step} ${p.for.join(',')}`).toBe(true);
    expect(setA.plans.length).toBeGreaterThan(base.set.plans.length);
  });

  it('no timing, clock or path reaches the file', () => {
    expect(textA.replace(/[0-9a-f]{64}/g, '')).not.toMatch(/\d{13}|took|\\\\|[A-Z]:\//);
  });
});

describe('coverage: every class, bin and viewport the docs name', () => {
  it('each class has a layout, for every b-bin and both viewports, for exactly the screens its mode shows (and none for the rest)', () => {
    const graph = prepareSite(site).graph;
    const searched = searchedBy();
    const labels = new Map<string, Set<string>>();
    for (const p of setA.plans) for (const f of p.for) (labels.get(p.step) ?? labels.set(p.step, new Set()).get(p.step))?.add(f.split('+')[0] as string);
    for (const step of graph.steps) {
      for (const v of REFERENCE_VIEWPORTS) {
        for (const classId of CLASSES) {
          for (const b of SEARCH.bBins) {
            const want = searched.get(classId)?.has(step.id) === true;
            expect(labels.get(step.id)?.has(`${classId}/b${b}@${v.width}x${v.height}`) ?? false, `${step.id} ${classId} b${b} ${v.width}`).toBe(want);
          }
        }
      }
    }
  });

  it('the stats say the same: no unserved niche, no seed failure', () => {
    const niches = [...searchedBy().values()].reduce((n, steps) => n + steps.size, 0) * SEARCH.bBins.length * REFERENCE_VIEWPORTS.length;
    expect(setA.search).toMatchObject({ unserved: 0, niches });
  });
});

describe('every shipped page passes the core gate again, from the output', () => {
  const viewport = { width: 390, height: 844 };

  async function shipped(depsMutator?: (d: ReturnType<ReturnType<typeof prepareSite>['depsFor']>) => ReturnType<ReturnType<typeof prepareSite>['depsFor']>) {
    const prepared = prepareSite(site);
    const deps = depsMutator ? depsMutator(prepared.depsFor(viewport)) : prepared.depsFor(viewport);
    const result = await searchViewport(deps, viewport, holdVariants(prepared.graph), { seed: 5, evalsPerStep: EVALS, rejected: new Set() });
    return { deps, result, graph: prepared.graph };
  }

  it('positive: I1-I4 references, I6, I7, I8 hold for each page of each shipped plan', async () => {
    const { deps, result, graph } = await shipped();
    expect(result.shipped.length).toBeGreaterThan(100);
    for (const s of result.shipped) {
      const step = graph.steps.find((x) => x.id === s.step) as FlowStep;
      const basis = step.kind === 'review' ? deps.review?.(step.for) : undefined;
      // A merged run answers for each of its steps (I6): every field they asked for, and it stays one page.
      const names = s.steps.flatMap((id) => {
        const original = originalFields(id as StepId, { graph, actions: deps.contracts, ...(basis ? { review: basis } : {}) });
        if (!original.ok) throw new Error(`original fields of ${id}`);
        return original.fields;
      });
      if (s.steps.length > 1) expect(s.plans, `${s.step} ${s.classId} b${s.bBin}: a merged run is one page`).toHaveLength(1);
      const ctx = planContextFor(step, names, deps, s.plans, basis);
      for (const plan of s.plans) {
        const checked = checkPlan(plan, deps.validatePlan, ctx);
        expect(checked.ok, `${s.step} ${s.classId} b${s.bBin}${s.holdLabel}: ${checked.ok ? '' : checked.errors.map((e) => e.detail).join('; ')}`).toBe(true);
      }
    }
  });

  it('guard (technical-doc 5.4): the fitness of every shipped elite is at least the solver\u2019s own layout for its niche', async () => {
    const { result } = await shipped();
    expect(result.regression.length).toBeGreaterThan(100);
    const fitness = (e: (typeof result.regression)[number]['shaped']): number => -(e.idealMs + AGENTS.fitnessWeight * excessMs(e));
    for (const row of result.regression) expect(fitness(row.shaped), `${row.step} ${row.group} b${row.bBin}`).toBeGreaterThanOrEqual(fitness(row.solver) - 1e-9);
  });

  it('negative: a gate that refuses every plan ships nothing and says so', async () => {
    const { result } = await shipped((d) => ({ ...d, validatePlan: (() => false) as typeof d.validatePlan }));
    expect(result.shipped).toEqual([]);
    expect(result.stats.niches).toBe(0);
    expect(result.seedFailures.length).toBeGreaterThan(0);
  });

  it('negative: a plan the audit rejected is passed over and the next best ships for that niche', async () => {
    const first = await shipped();
    const prepared = prepareSite(site);
    const target = first.result.shipped.find((s) => s.classId === 'C3' && s.bBin === 2 && s.holdLabel === '' && s.plans.length > 1) ?? first.result.shipped.find((s) => s.classId === 'C3' && s.bBin === 2 && s.holdLabel === '');
    if (target === undefined) throw new Error('niche missing');
    const hashes = await Promise.all(target.plans.map((p) => planHash(p)));
    const again = await searchViewport(prepared.depsFor(viewport), viewport, holdVariants(prepared.graph), { seed: 5, evalsPerStep: EVALS, rejected: new Set(hashes) });
    const hashesOf = async (plans: readonly ScreenPlan[]): Promise<string[]> => Promise.all(plans.map((p) => planHash(p)));
    const now = again.shipped.find((s) => s.step === target.step && s.classId === 'C3' && s.bBin === 2 && s.holdLabel === '');
    for (const h of await hashesOf(now?.plans ?? [])) expect(hashes).not.toContain(h);
    for (const s of again.shipped) for (const h of await hashesOf(s.plans)) expect(hashes, `${s.step} ${s.classId}`).not.toContain(h);
  });
});

describe('the archive on a synthetic problem (pure)', () => {
  // Fitness: the fewer pages the better, ties to the smaller largest page. Every layout of 5 units is legal
  // except one the check refuses: that one must never be in the archive.
  const UNITS = 5;
  const BAD = 'cards:2,3';
  const fitness = (g: Genome): number => -(g.sizes.length * 100 + Math.max(...g.sizes));
  const check = (g: Genome): Verdict => (`${g.choice}:${g.sizes.join(',')}` === BAD ? { ok: false } : { ok: true, fitness: fitness(g) });
  const seed: Genome = { choice: 'cards', sizes: [1, 1, 1, 1, 1] };

  it('same seed, same archive; a refused layout is never kept; elites are legal and total the same units', () => {
    const a = runSearch([seed], check, 400, rngFor(3, 'x'));
    const b = runSearch([seed], check, 400, rngFor(3, 'x'));
    expect([...a.cells]).toEqual([...b.cells]);
    for (const ranked of a.cells.values()) {
      for (const e of ranked) {
        expect(`${e.genome.choice}:${e.genome.sizes.join(',')}`).not.toBe(BAD);
        expect(e.genome.sizes.reduce((x, y) => x + y, 0)).toBe(UNITS);
        expect(e.fitness).toBe(fitness(e.genome));
      }
    }
    expect(a.stats.refused).toBeGreaterThan(0); // the search did try the refused layout
  });

  it('finds the exhaustive optimum of each cell it reaches, and is never worse than its seed', () => {
    const a = runSearch([seed], check, 1500, rngFor(9, 'y'));
    const onePage = a.cells.get('cards/all')?.[0];
    expect(onePage?.genome.sizes).toEqual([5]);
    const seedCell = a.cells.get('cards/1')?.[0];
    expect(seedCell?.fitness).toBeGreaterThanOrEqual(fitness(seed));
    // a niche with a limit of 3 units per page gets the best layout with pages of at most 3
    const best3 = candidatesFor(a, 'cards', 3)[0];
    expect(Math.max(...(best3?.genome.sizes ?? [99]))).toBeLessThanOrEqual(3);
    expect(best3?.fitness).toBe(Math.max(...[...a.cells.values()].flat().filter((e) => e.genome.choice === 'cards' && Math.max(...e.genome.sizes) <= 3).map((e) => e.fitness)));
  });

  it('different seeds are different streams', () => {
    const a = rngFor(1, 'n');
    const b = rngFor(2, 'n');
    expect([a.next(), a.next(), a.next()]).not.toEqual([b.next(), b.next(), b.next()]);
    const c = rngFor(1, 'n');
    const d = rngFor(1, 'n');
    expect([c.next(), c.next(), c.next()]).toEqual([d.next(), d.next(), d.next()]);
    expect(rngFor(1, 'm').next()).not.toBe(rngFor(1, 'n').next());
  });
});

describe('mutation never loses or repeats a unit (I6)', () => {
  const genome = fc.record({
    choice: fc.constantFrom('cards' as const, 'list' as const),
    sizes: fc.array(fc.integer({ min: 1, max: 6 }), { minLength: 1, maxLength: 8 }),
  });

  it('property: the sizes always add up, every page holds at least one unit, and a child differs from its parent', () => {
    fc.assert(
      fc.property(genome, fc.integer({ min: 0, max: 2 ** 31 }), (g, seed) => {
        const rng = rngFor(seed, 'p');
        let at: Genome = g;
        const total = g.sizes.reduce((a, b) => a + b, 0);
        for (let i = 0; i < 20; i += 1) {
          const child = mutate(at, rng);
          if (child === undefined) break;
          expect(child.sizes.reduce((a, b) => a + b, 0)).toBe(total);
          expect(Math.min(...child.sizes)).toBeGreaterThanOrEqual(1);
          expect(`${child.choice}:${child.sizes.join(',')}`).not.toBe(`${at.choice}:${at.sizes.join(',')}`);
          at = child;
        }
      }),
      { numRuns: 200 },
    );
  });

  it('the cell of a layout is its fullest page, binned', () => {
    expect(kBinOf({ choice: 'list', sizes: [1, 1] })).toBe(1);
    expect(kBinOf({ choice: 'list', sizes: [2, 1] })).toBe(2);
    expect(kBinOf({ choice: 'list', sizes: [3, 3] })).toBe(3);
    expect(kBinOf({ choice: 'list', sizes: [6] })).toBeNull();
  });
});

describe('the command', () => {
  it('--seed and --evals are checked and recorded; --no-search keeps the mode plans alone', async () => {
    const bad = captureIo();
    expect(await run(['build', tempSite(), '--seed', 'x'], {}, bad, process.cwd())).toBe(1);
    expect(bad.errText()).toContain('--seed must be a whole number');
    expect(await run(['build', tempSite(), '--evals', '10'], {}, captureIo(), process.cwd())).toBe(1);
    const dir = tempSite();
    const io = captureIo();
    expect(await run(['build', dir, '--no-search'], {}, io, process.cwd())).toBe(0);
    expect(io.outText()).not.toContain('search:');
  });

  it('with search on, the summary names the seed, and the build set carries it (no timing in the file)', async () => {
    const dir = tempSite();
    const io = captureIo();
    expect(await run(['build', dir, '--seed', '42', '--evals', String(EVALS)], {}, io, process.cwd())).toBe(0);
    expect(io.outText()).toMatch(/search: seed 42, \d+ archive\(s\)/);
    expect(io.outText()).toMatch(/search and build took [\d.]+ s/);
    const file = JSON.parse((await import('node:fs')).readFileSync(`${dir}/attest/build.json`, 'utf8')) as BuildSet;
    expect(file.search).toMatchObject({ seed: 42, evalsPerStep: EVALS });
    cleanTempSites();
  });
});
