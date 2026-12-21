import { describe, expect, it } from 'vitest';
import { FLOW_GRAPH_CONTRACT, PROFILE_CONTRACT, migrate, migrateFlowGraph, migrateProfile } from '../../src/migrate';

describe('migrate', () => {
  it('v1 to v1 is the identity', () => {
    const graph = { version: 1, flow: 'book_room', steps: [] };
    const r = migrateFlowGraph(graph);
    expect(r).toEqual({ ok: true, value: graph, from: 1, to: 1 });
    expect(migrateProfile({ v: 1, needs: {}, updated: '2026-12-21' })).toMatchObject({ ok: true, from: 1, to: 1 });
  });

  it('a future version is refused (FlowGraph: regenerate; profile: ignore and offer setup, F-09)', () => {
    const f = migrateFlowGraph({ version: 2 });
    expect(f).toMatchObject({ ok: false, reason: 'future' });
    expect(migrateProfile({ v: 9 })).toMatchObject({ ok: false, reason: 'future' });
  });

  it('missing, non-integer or non-object input is invalid', () => {
    for (const bad of [null, 5, [], {}, { version: '1' }, { version: 1.5 }]) {
      expect(migrateFlowGraph(bad)).toMatchObject({ ok: false, reason: 'invalid' });
    }
    expect(PROFILE_CONTRACT.field).toBe('v');
    expect(FLOW_GRAPH_CONTRACT.field).toBe('version');
  });

  it('an old version without a step is unsupported; steps chain up to current', () => {
    const c = {
      name: 'Thing',
      field: 'v',
      current: 3,
      steps: [
        { from: 1, up: (x: Readonly<Record<string, unknown>>) => ({ ...x, a: 1 }) },
        { from: 2, up: (x: Readonly<Record<string, unknown>>) => ({ ...x, b: (x['a'] as number) + 1 }) },
      ],
    };
    expect(migrate(c, { v: 1 })).toEqual({ ok: true, value: { v: 3, a: 1, b: 2 }, from: 1, to: 3 });
    expect(migrate(c, { v: 2, a: 5 })).toMatchObject({ ok: true, value: { v: 3, b: 6 } });
    expect(migrate({ ...c, steps: [] }, { v: 1 })).toMatchObject({ ok: false, reason: 'unsupported' });
    expect(migrate(c, { v: 0 })).toMatchObject({ ok: false, reason: 'unsupported' });
  });

  it('does not mutate its input', () => {
    const input = Object.freeze({ version: 1 });
    expect(() => migrateFlowGraph(input)).not.toThrow();
  });
});
