/**
 * The shipped validators are generated source (no `new Function`, CSP-safe). This proves the
 * generated code and the runtime-compiled Ajv validators give the same verdict.
 */
import { readFileSync } from 'node:fs';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { ValidateFn } from '../../src/compile/validate';
import { EQUAL_SOURCE, generateValidatorSource } from '../../src/compile/validators-build';
import { schemaSet, validators } from './schemas';

type Exported = Record<'plan' | 'copyTable' | 'glossary' | 'auditRecord' | 'flowGraph' | 'siteSpec' | 'profile', ValidateFn>;
const hotelFile = (name: string): unknown => JSON.parse(readFileSync(new URL(`../../../../sites/hotel/${name}`, import.meta.url), 'utf8'));

const cjs = generateValidatorSource(schemaSet, false);
const esm = generateValidatorSource(schemaSet, true);
const mod = { exports: {} as Exported };
// Test-only evaluation of the generated CommonJS text; shipped code imports the ESM build instead.
new Function('module', 'exports', cjs)(mod, mod.exports);
const generated = mod.exports;

const plan = {
  v: 2, catalog: '0.4.0', step: 'review', class: 'C2',
  nodes: [{ c: 'ss-heading', level: 1, text: 'review.title' }, { c: 'ss-status' }],
  moreDetails: [], source: 'cache',
};
const table = { meta: { locale: 'hi-IN', version: 1 }, 'a.b': { text: 'x ⟦N1⟧', params: ['n'] } };
const glossary = { version: 1, names: {}, locked: { 'T.a': { en: 'A', hi: 'B' } } };
const record = {
  planHash: 'c'.repeat(64), catalogHash: 'd'.repeat(64), result: 'fail',
  checks: { axe: { violations: 2, incomplete: 1, rulesVersion: '4' }, analytic: 'fail' },
  ts: '2027-01-04T10:12:00Z', keyId: 'k1', sig: `${'Q'.repeat(86)}==`,
};
// The hotel's own files: the FlowGraph and the site spec that flow/load.ts and flow/site-spec.ts check.
// The stored NeedsProfile (profile.schema.json): a chosen look, a chosen language and a measured pointer.
const profile = {
  v: 1, preset: 'large-simple', share: true, updated: '2026-12-22',
  needs: { 'language.read': { value: 'hi-IN', src: 'user' }, 'motor.pointer': { value: { a: 120, b: 80, errorRate: 0.1 }, src: 'measured' } },
};
const docs = { plan, copyTable: table, glossary, auditRecord: record, flowGraph: hotelFile('shapeshift-flows.json'), siteSpec: hotelFile('shapeshift-spec.json'), profile } as const;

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
      expect(src).not.toContain('ajv/dist/runtime'); // no helper import either: the page loads this file as it is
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

describe('the inlined equality test (uniqueItems, const, enum)', () => {
  const inlined = new Function(`return (${EQUAL_SOURCE})`)() as (a: unknown, b: unknown) => boolean;
  // An independent oracle: two JSON values are equal when their key-sorted text is.
  const canon = (v: unknown): string =>
    JSON.stringify(v, (_k, x: unknown) =>
      x !== null && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort(([p], [q]) => (p < q ? -1 : p > q ? 1 : 0))) : x,
    );
  const oracle = (a: unknown, b: unknown): boolean => canon(a) === canon(b);

  it('agrees with an independent key-sorted comparison on JSON values, and on a copy of the same value', () => {
    fc.assert(
      fc.property(fc.jsonValue(), fc.jsonValue(), (a, b) => inlined(a, b) === oracle(a, b) && inlined(a, structuredClone(a)) && inlined(b, structuredClone(b))),
      { numRuns: 500 },
    );
  });

  it('tells apart what a unique list must tell apart', () => {
    expect(inlined([1, '1'], [1, 1])).toBe(false);
    expect(inlined({ a: 1, b: 2 }, { b: 2, a: 1 })).toBe(true);
    expect(inlined({ a: 1 }, { a: 1, b: undefined })).toBe(false);
    expect(inlined([], {})).toBe(false);
    expect(inlined(null, {})).toBe(false);
    expect(inlined({ a: undefined }, { b: undefined })).toBe(false);
  });
});
