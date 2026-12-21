import Ajv2020 from 'ajv/dist/2020';
import standaloneCode from 'ajv/dist/standalone';
import { describe, expect, it } from 'vitest';
import schema from '../../schemas/flow-graph.schema.json';
import { loadFlowGraph } from '../../src/flow/load';
import type { GraphValidator } from '../../src/flow/load';
import { lintAgainstActions, lintFlowGraph } from '../../src/flow/lint';
import { hotelActions, hotelGraph, hotelJson } from './hotel';

const clone = (): Record<string, unknown> => structuredClone(hotelJson) as Record<string, unknown>;
const stepsOf = (g: Record<string, unknown>): Record<string, unknown>[] => g['steps'] as Record<string, unknown>[];

describe('FlowGraph loader', () => {
  it('loads the hotel flow and lints it clean against the hotel contracts', () => {
    const graph = hotelGraph();
    expect(graph.steps.map((s) => s.id)).toContain('commit');
    expect(lintFlowGraph(graph)).toEqual([]);
    expect(lintAgainstActions(graph, hotelActions)).toEqual([]);
  });

  it('rejects a future version and a missing version with a clear error', () => {
    const future = loadFlowGraph({ ...clone(), version: 2 });
    expect(future.ok).toBe(false);
    if (!future.ok) expect(future.errors[0]?.detail).toMatch(/newer/);
    expect(loadFlowGraph({}).ok).toBe(false);
    expect(loadFlowGraph(null).ok).toBe(false);
  });

  it('is strict: unknown keys and bad kinds fail', () => {
    const g = clone();
    stepsOf(g)[0]!['surprise'] = 1;
    expect(loadFlowGraph(g).ok).toBe(false);
    const h = clone();
    stepsOf(h)[0]!['kind'] = 'teleport';
    expect(loadFlowGraph(h).ok).toBe(false);
  });

  it.each(['http_headers', 'backend_token'])('rejects the reserved vault key %s (PQ-4)', (name) => {
    const g = clone();
    const details = stepsOf(g).find((s) => s['id'] === 'guest_details')!;
    (details['fields'] as Record<string, unknown>[])[0]!['name'] = name;
    const r = loadFlowGraph(g);
    expect(r.ok).toBe(false);
  });

  it('rejects the synthetic step id reconcile', () => {
    const g = clone();
    stepsOf(g)[0]!['id'] = 'reconcile';
    expect(loadFlowGraph(g).ok).toBe(false);
  });

  const mutate = (fn: (steps: Record<string, unknown>[]) => void): ReturnType<typeof loadFlowGraph> => {
    const g = clone();
    fn(stepsOf(g));
    return loadFlowGraph(g);
  };
  const failsWith = (r: ReturnType<typeof loadFlowGraph>, rule: RegExp): void => {
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors.map((e) => e.detail).join('\n')).toMatch(rule);
  };

  it('lint: irreversible needs an earlier review for it (I8, S-03)', () => {
    failsWith(mutate((s) => void s.splice(s.findIndex((x) => x['id'] === 'review'), 1)), /review/);
  });

  it('lint: dangling next, duplicate ids and unreachable steps', () => {
    failsWith(mutate((s) => void (s[0]!['next'] = 'nowhere')), /missing step nowhere/);
    failsWith(mutate((s) => void (s[1]!['id'] = 'dates')), /used twice/);
    failsWith(mutate((s) => void (s[3]!['next'] = 'commit')), /unreachable/);
  });

  it('lint: loops never reach a result', () => {
    failsWith(mutate((s) => void (s.find((x) => x['id'] === 'commit')!['next'] = 'dates')), /loop/);
  });

  it('lint: reconcile_with must differ from the action', () => {
    failsWith(mutate((s) => void (s.find((x) => x['id'] === 'commit')!['reconcile_with'] = 'book_room')), /reconcile_with/);
  });

  it('contract lint: wrong effects, unknown args and unfilled inputs', () => {
    const graph = hotelGraph();
    const demote = hotelActions.map((a) => (a.name === 'book_room' ? { ...a, effect: 'write' as const } : a));
    expect(lintAgainstActions(graph, demote).map((e) => e.detail).join()).toMatch(/book_room is write, expected irreversible/);
    const steps = graph.steps.filter((s) => s.id !== 'choose_room').map((s) => (s.id === 'policies' ? { ...s, next: 'room_details' } : s));
    const noRoom = { ...graph, steps } as typeof graph;
    expect(lintAgainstActions(noRoom, hotelActions).map((e) => e.detail).join()).toMatch(/needs room/);
    const noVault = hotelActions.map((a) => (a.name === 'book_room' ? { ...a, slyData: { reads: [] as never, writes: [] } } : a));
    expect(lintAgainstActions(graph, noVault).map((e) => e.detail).join()).toMatch(/not in any action's slyData\.reads/);
  });
});

describe('extend (D-57)', () => {
  const holdStep = (g: Record<string, unknown>): Record<string, unknown> => stepsOf(g).find((s) => s['id'] === 'hold')!;

  it('the hotel hold step extends with extend_hold and lints clean', () => {
    const graph = hotelGraph();
    const hold = graph.steps.find((s) => s.id === 'hold');
    expect(hold).toMatchObject({ kind: 'write', action: 'hold_room', undo: 'release_hold', extend: 'extend_hold' });
    expect(lintAgainstActions(graph, hotelActions)).toEqual([]);
  });

  it('only a write step may extend; extend must be a different action than the write and the undo', () => {
    const onRead = clone();
    stepsOf(onRead)[3]!['extend'] = 'extend_hold';
    expect(loadFlowGraph(onRead).ok).toBe(false);
    const same = clone();
    holdStep(same)['extend'] = 'hold_room';
    const r = loadFlowGraph(same);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors.map((e) => e.detail).join()).toMatch(/extend must differ/);
    const sameAsUndo = clone();
    holdStep(sameAsUndo)['extend'] = 'release_hold';
    expect(loadFlowGraph(sameAsUndo).ok).toBe(false);
  });

  it('contract lint: extend must be a write that can be filled', () => {
    const graph = hotelGraph();
    const asRead = hotelActions.map((a) => (a.name === 'extend_hold' ? { ...a, effect: 'read' as const } : a));
    expect(lintAgainstActions(graph, asRead).map((e) => e.detail).join()).toMatch(/extend_hold is read, expected write/);
    const unknown = hotelActions.filter((a) => a.name !== 'extend_hold');
    expect(lintAgainstActions(graph, unknown).map((e) => e.detail).join()).toMatch(/unknown action extend_hold/);
  });
});

describe('precompiled validator (the browser cannot compile at runtime under the CSP)', () => {
  it('the schema precompiles, and the standalone code agrees with the runtime validator', () => {
    const ajv = new Ajv2020({ strict: true, allErrors: true, discriminator: true, code: { source: true } });
    const code = standaloneCode(ajv, ajv.compile(schema));
    const module = { exports: {} as unknown };
    // The generated code needs one runtime helper (ajv/dist/runtime/equal, which a browser build bundles).
    // A JSON comparison stands in for it here, because the import boundary rule matches any `runtime/` path.
    const equal = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);
    const require = (name: string): unknown => {
      if (name === 'ajv/dist/runtime/equal') return { default: equal };
      throw new Error(`unexpected require ${name}`);
    };
    new Function('module', 'exports', 'require', code)(module, module.exports, require);
    const precompiled = module.exports as GraphValidator;

    const bad = clone();
    stepsOf(bad)[0]!['kind'] = 'teleport';
    const reserved = clone();
    ((stepsOf(reserved).find((s) => s['id'] === 'guest_details')!['fields'] as Record<string, unknown>[])[0]!)['name'] = 'http_headers';
    for (const input of [hotelJson, bad, reserved, { version: 1 }]) {
      const a = loadFlowGraph(input);
      const b = loadFlowGraph(input, precompiled);
      expect(b.ok).toBe(a.ok);
    }
    expect(loadFlowGraph(hotelJson, precompiled).ok).toBe(true);
  });
});
