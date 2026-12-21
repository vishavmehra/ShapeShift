/** PR-07 (I1): rendered elements are a subset of the catalog. Positive and negative. */
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { catalogAllowlist } from '../../src/compile/catalog-allowlist';
import { checkCatalogOnly } from '../../src/compile/invariants/catalog-only';
import { validatePlan } from '../../src/compile/validate';
import { node, planOf } from './fixtures';
import { realCatalog, schemaSet, validators } from './schemas';

const allowed = new Set(['ss-heading', 'ss-button', 'ss-status', 'ss-text', 'ss-choice-cards']);
const arbAllowed = fc.constantFrom(...allowed).map((c) => node({ c }));
const FOREIGN = ['div', 'script', 'img', 'iframe', 'a', 'ss-evil', 'SS-HEADING', 'ss-heading ', ' ss-heading', 'ss-', '', 'ss-heading\u200b'];
const arbForeign = fc.oneof(
  fc.constantFrom(...FOREIGN),
  fc.string().filter((s) => !allowed.has(s)),
);

describe('I1 catalog only', () => {
  it('passes every plan built only from catalog elements', () => {
    fc.assert(
      fc.property(fc.array(arbAllowed, { minLength: 1, maxLength: 12 }), (nodes) =>
        checkCatalogOnly(planOf(nodes), allowed).ok,
      ),
      { numRuns: 1000 },
    );
  });

  it('fails a plan with any element outside the catalog, wherever it sits', () => {
    fc.assert(
      fc.property(
        fc.array(arbAllowed, { minLength: 0, maxLength: 8 }),
        arbForeign,
        fc.nat(),
        (nodes, bad, at) => {
          const list = [...nodes];
          list.splice(at % (list.length + 1), 0, node({ c: bad }));
          const r = checkCatalogOnly(planOf(list), allowed);
          return !r.ok && r.errors.every((e) => e.code === 'INVARIANT' && e.detail.startsWith('I1:'));
        },
      ),
      { numRuns: 1000 },
    );
  });

  it('never puts the offending name into the error detail (untrusted live plan)', () => {
    const r = checkCatalogOnly(planOf([node({ c: 'script-INJECTED-NAME' })]), allowed);
    expect(JSON.stringify(r.errors)).not.toContain('INJECTED');
  });

  it('reads the allowlist from a catalog schema, and the schema agrees', () => {
    const list = catalogAllowlist(schemaSet.catalog);
    expect([...list].sort()).toEqual(['ss-button', 'ss-heading', 'ss-status']);
    const evil = planOf([node({ c: 'ss-evil' })]);
    expect(checkCatalogOnly(evil, list).ok).toBe(false);
    expect(validatePlan(evil, validators.plan).ok).toBe(false); // second layer: Ajv
  });

  it('the real catalog.schema.json lists only ss-* elements that it defines', () => {
    const real = realCatalog() as { $defs: Record<string, unknown> };
    const names = [...catalogAllowlist(real)];
    expect(names).toEqual(expect.arrayContaining(['ss-heading', 'ss-button', 'ss-status']));
    for (const n of names) {
      expect(n).toMatch(/^ss-/);
      expect(real.$defs[n]).toBeDefined();
    }
  });
});
