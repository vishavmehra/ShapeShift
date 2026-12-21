// Contract test between the solver and the live catalog schema: every node the solver writes must
// validate against packages/core/schemas/catalog.schema.json (invariants I1 and I4). Fails when
// either side drifts. Ajv 8 strict mode, as in test/catalog/catalog-schema.test.ts.
import { readFileSync } from 'node:fs';
import Ajv2020 from 'ajv/dist/2020';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { derive } from '../../src/derive/derive';
import { catalogViewFromSchema } from '../../src/layout/catalog-view';
import { solve } from '../../src/layout/solver';
import { profileArb } from '../derive/arbitraries';
import { derivedFor, field, stepArb, stepOf, viewportArb } from './fixtures';

const schema: unknown = JSON.parse(readFileSync(new URL('../../schemas/catalog.schema.json', import.meta.url), 'utf8'));
const validate = new Ajv2020({ strict: true, allErrors: true }).compile(schema as object);
const catalog = catalogViewFromSchema(schema);

const nodesOf = (r: ReturnType<typeof solve>) => {
  if (!r.ok) throw new Error(`${r.reason} ${r.detail ?? ''}`);
  return r.value.plans.flatMap((p) => p.nodes);
};
const complaints = (nodes: readonly object[]) =>
  nodes.flatMap((n) => (validate(n) ? [] : [{ n, errors: validate.errors }]));

describe('solver output validates against catalog.schema.json', () => {
  it('the validator is live: it rejects a node in the old `text` shape', () => {
    expect(validate({ c: 'ss-text', text: 'step.x', bind: { field: 'f' } })).toBe(false);
  });

  it('for any step, profile and viewport', () => {
    fc.assert(
      fc.property(stepArb(), profileArb, viewportArb, (step, profile, viewportHeightPx) => {
        const nodes = nodesOf(solve({ step, derived: derive(profile), catalog, viewportHeightPx }));
        expect(complaints(nodes)).toEqual([]);
      }),
      { numRuns: 300 },
    );
  });

  it('for every field kind in lean, large and one-step', () => {
    for (const preset of ['keyboard-fast', 'large-simple', 'one-step'] as const) {
      const step = stepOf((['text', 'number', 'date', 'choice'] as const).map((k, i) => field(i, k, i + 5)));
      const nodes = nodesOf(solve({ step, derived: derivedFor(preset, 200), catalog, viewportHeightPx: 800 }));
      expect(complaints(nodes)).toEqual([]);
    }
  });

  it('passes through optional input properties the schema allows', () => {
    const f = { ...field(0, 'text'), hint: 'field.f0.hint', required: true, inputType: 'email', autocomplete: 'email' } as const;
    const step = stepOf([f as never, { ...field(1, 'number'), min: 1, max: 14 }, { ...field(2, 'date'), min: '$flow.today' }]);
    const nodes = nodesOf(solve({ step, derived: derivedFor('large-simple', 200), catalog, viewportHeightPx: 2000 }));
    expect(complaints(nodes)).toEqual([]);
    expect(nodes.find((n) => n.c === 'ss-text')).toMatchObject({ type: 'email', autocomplete: 'email', required: true });
  });
});
