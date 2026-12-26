// arbSmallFlowGraph (arbitraries/flow-graph.ts, T-549): every graph it makes is a valid FlowGraph, small, and not all alike. The validator is
// the loader's own (flow/load.ts: migrate, the generated schema validator, then the lint), the one a site's graph goes through at start.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { VAULT_MAX_FIELDS } from '../../src/config/thresholds';
import { lintFlowGraph } from '../../src/flow/lint';
import { loadFlowGraph } from '../../src/flow/load';
import { FLOW_STEP_KINDS } from '../../src/types';
import type { FlowGraph } from '../../src/types';
import { arbFlowGraph, arbSmallFlowGraph } from './index';

const RUNS = 300;
const STEPS_MAX = 12; // two collects of two fields, two reads, choose, info, write, review, irreversible, result: ten at most, two spare
const kindsOf = (g: FlowGraph): string[] => g.steps.map((s) => s.kind);

describe('arbSmallFlowGraph', () => {
  it('every graph passes the loader: schema validator, then lint, with the graph unchanged', () => {
    fc.assert(
      fc.property(arbSmallFlowGraph, (graph) => {
        const loaded = loadFlowGraph(graph);
        expect(loaded.ok, loaded.ok ? '' : loaded.errors.map((e) => e.detail).join('; ')).toBe(true);
        if (loaded.ok) expect(loaded.graph).toEqual(graph);
      }),
      { numRuns: RUNS },
    );
  });

  it('every graph lints clean on its own, and the vault stays under its cap', () => {
    fc.assert(
      fc.property(arbSmallFlowGraph, (graph) => {
        expect(lintFlowGraph(graph)).toEqual([]);
        const vault = graph.steps.flatMap((s) => (s.kind === 'collect' ? s.fields.filter((f) => 'vault' in f) : []));
        expect(vault.length).toBeLessThanOrEqual(VAULT_MAX_FIELDS);
      }),
      { numRuns: RUNS },
    );
  });

  it('is small: a chain of at most twelve steps, ending in the one result, with unique ids', () => {
    fc.assert(
      fc.property(arbSmallFlowGraph, (graph) => {
        expect(graph.steps.length).toBeGreaterThanOrEqual(1);
        expect(graph.steps.length).toBeLessThanOrEqual(STEPS_MAX);
        expect(graph.steps.at(-1)?.kind).toBe('result');
        expect(kindsOf(graph).filter((k) => k === 'result')).toHaveLength(1);
        expect(new Set(graph.steps.map((s) => s.id)).size).toBe(graph.steps.length);
      }),
      { numRuns: RUNS },
    );
  });

  it('is not one shape: over a sample every step kind appears, with and without titles, suggestions and vault fields', () => {
    const sample = fc.sample(arbSmallFlowGraph, 400);
    const seen = new Set(sample.flatMap(kindsOf));
    for (const kind of FLOW_STEP_KINDS) expect(seen.has(kind), `a ${kind} step was drawn`).toBe(true);
    expect(new Set(sample.map((g) => g.steps.length)).size).toBeGreaterThan(4);
    expect(sample.some((g) => g.steps.some((s) => s.title_key !== undefined))).toBe(true);
    expect(sample.some((g) => g.steps.every((s) => s.title_key === undefined))).toBe(true);
    expect(sample.some((g) => g.suggestable !== undefined)).toBe(true);
    expect(sample.some((g) => g.suggestable === undefined)).toBe(true);
    expect(sample.some((g) => g.steps.some((s) => s.kind === 'collect' && s.fields.some((f) => 'vault' in f)))).toBe(true);
  });

  it('the check can fail: a drawn graph with a step taken out is refused', () => {
    // A graph with an irreversible step has its review: cutting the review leaves a dangling `next` and no review before the action.
    const withCommit = fc.sample(arbSmallFlowGraph, 400).find((g) => kindsOf(g).includes('irreversible'));
    expect(withCommit, 'a graph with an irreversible step was drawn').toBeDefined();
    if (withCommit === undefined) return;
    const cut = { ...withCommit, steps: withCommit.steps.filter((s) => s.kind !== 'review') };
    expect(loadFlowGraph(cut).ok).toBe(false);
    expect(loadFlowGraph({ ...withCommit, version: 2 }).ok).toBe(false);
  });
});

describe('arbFlowGraph', () => {
  it('is still the shipped hotel graph', () => {
    const [graph] = fc.sample(arbFlowGraph, 1);
    expect(graph?.steps.map((s) => s.id)).toContain('commit');
    expect(graph !== undefined && loadFlowGraph(graph).ok).toBe(true);
  });
});
