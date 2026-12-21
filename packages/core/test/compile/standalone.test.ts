/**
 * The shipped validators are generated source (no `new Function`, CSP-safe). This proves the
 * generated code and the runtime-compiled Ajv validators give the same verdict.
 */
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { ValidateFn } from '../../src/compile/validate';
import { generateValidatorSource } from '../../src/compile/validators-build';
import { schemaSet, validators } from './schemas';

type Exported = Record<'plan' | 'copyTable' | 'glossary' | 'auditRecord', ValidateFn>;

const cjs = generateValidatorSource(schemaSet, false);
const esm = generateValidatorSource(schemaSet, true);
const mod = { exports: {} as Exported };
// Test-only evaluation of the generated CommonJS text; shipped code imports the ESM build instead.
new Function('module', 'exports', cjs)(mod, mod.exports);
const generated = mod.exports;

const plan = {
  v: 1, catalog: '0.3.0', step: 'review', class: 'C2',
  nodes: [{ c: 'ss-heading', level: 1, text: 'review.title' }, { c: 'ss-status' }],
  moreDetails: [], source: 'cache',
};
const table = { meta: { locale: 'hi-IN', version: 1 }, 'a.b': { text: 'x ⟦N1⟧', params: ['n'] } };
const glossary = { names: {}, locked: { 'T.a': { en: 'A', hi: 'B' } } };
const record = {
  planHash: 'c'.repeat(64), catalogHash: 'd'.repeat(64), result: 'fail',
  checks: { axe: { violations: 2, incomplete: 1, rulesVersion: '4' }, analytic: 'fail' },
  ts: '2027-01-04T10:12:00Z', keyId: 'k1', sig: `${'Q'.repeat(86)}==`,
};
const docs = { plan, copyTable: table, glossary, auditRecord: record } as const;

// Replace one value somewhere inside a valid document with junk, or delete it.
function mutate(doc: unknown, pick: number, junk: unknown, del: boolean): unknown {
  const copy = structuredClone(doc) as Record<string, unknown>;
  const paths: (readonly string[])[] = [];
  const walk = (o: unknown, p: readonly string[]): void => {
    if (o !== null && typeof o === 'object') {
      for (const [k, v] of Object.entries(o)) { paths.push([...p, k]); walk(v, [...p, k]); }
    }
  };
  walk(copy, []);
  const path = paths[pick % paths.length];
  if (path === undefined) return copy;
  let at = copy as Record<string, unknown>;
  for (const k of path.slice(0, -1)) at = at[k] as Record<string, unknown>;
  const last = path[path.length - 1] as string;
  if (del) delete at[last]; else at[last] = junk;
  return copy;
}

describe('generated standalone validators', () => {
  it('contain no eval, Function or require', () => {
    for (const src of [cjs, esm]) {
      expect(src).not.toMatch(/new Function|\beval\(|\brequire\(/);
    }
    expect(esm).toMatch(/^"use strict";export const /);
  });

  it.each(Object.keys(docs) as (keyof typeof docs)[])('%s: accepts the valid document', (name) => {
    expect(generated[name](docs[name])).toBe(true);
    expect(validators[name](docs[name])).toBe(true);
  });

  it.each(Object.keys(docs) as (keyof typeof docs)[])('%s: same verdict as runtime on mutations', (name) => {
    fc.assert(
      fc.property(fc.nat(), fc.jsonValue(), fc.boolean(), (pick, junk, del) => {
        const doc = mutate(docs[name], pick, junk, del);
        return generated[name](doc) === validators[name](doc);
      }),
      { numRuns: 400 },
    );
  });

  it('rejects arbitrary JSON', () => {
    fc.assert(fc.property(fc.jsonValue(), (v) => !generated.plan(v) && !generated.auditRecord(v)));
  });
});
