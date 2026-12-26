// The validators file the bundle imports (compile/generated/validators.browser.generated.js; tools/build-validators.mjs, validators-build.ts generateBrowserValidatorSource).
// It holds only the four validators the page runs, without Ajv messages, schema notes or inlined $refs, because Ajv keeps the code of every validator in a file
// whether or not it is used, and the bundle is held to CORE_GZIP_KB (D-80). It must give the full file's verdicts, so what it leaves out changes no accept or refuse.
// That it matches the current schemas is `npm run validators:check`; this proves behaviour and what is absent.
import { readFileSync } from 'node:fs';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import * as lean from '../../src/compile/generated/validators.browser.generated';
import * as full from '../../src/compile/generated/validators.generated';
import { withoutNotes } from '../../src/compile/validators-build';
import type { ValidateFn } from '../../src/compile/validate';

const NAMES = ['plan', 'auditRecord', 'flowGraph', 'siteSpec'] as const;
const hotelFile = (name: string): unknown => JSON.parse(readFileSync(new URL(`../../../../sites/hotel/${name}`, import.meta.url), 'utf8'));
const docs = {
  plan: {
    v: 2, catalog: '0.4.0', step: 'review', class: 'C2',
    nodes: [{ c: 'ss-heading', level: 1, text: 'review.title' }, { c: 'ss-status' }],
    moreDetails: [], source: 'cache',
  },
  auditRecord: {
    planHash: 'c'.repeat(64), catalogHash: 'd'.repeat(64), result: 'fail',
    checks: { axe: { violations: 2, incomplete: 1, rulesVersion: '4' }, analytic: 'fail' },
    ts: '2027-01-04T10:12:00Z', keyId: 'k1', sig: `${'Q'.repeat(86)}==`,
  },
  flowGraph: hotelFile('shapeshift-flows.json'),
  siteSpec: hotelFile('shapeshift-spec.json'),
} as const;
const fn = (module: object, name: string): ValidateFn => (module as Record<string, ValidateFn>)[name] as ValidateFn;

// Replace one value somewhere inside a valid document with junk, or delete it (the same walk as standalone.test.ts).
function mutate(doc: unknown, pick: number, junk: unknown, del: boolean): unknown {
  const copy = structuredClone(doc) as Record<string, unknown>;
  const paths: (readonly string[])[] = [];
  const walk = (o: unknown, p: readonly string[]): void => {
    if (o !== null && typeof o === 'object') for (const [k, v] of Object.entries(o)) { paths.push([...p, k]); walk(v, [...p, k]); }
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

describe('the browser validators file', () => {
  it('exports exactly the four the page runs; the full file keeps all seven for tests and the CLI', () => {
    expect(Object.keys(lean).sort()).toEqual([...NAMES].sort());
    expect(Object.keys(full).sort()).toEqual(['auditRecord', 'copyTable', 'flowGraph', 'glossary', 'plan', 'profile', 'siteSpec']);
  });

  it.each(NAMES)('%s: accepts the valid document, as the full file does', (name) => {
    expect(fn(lean, name)(docs[name])).toBe(true);
    expect(fn(full, name)(docs[name])).toBe(true);
  });

  it.each(NAMES)('%s: the same verdict as the full file on mutations of the valid document', (name) => {
    fc.assert(
      fc.property(fc.nat(), fc.jsonValue(), fc.boolean(), (pick, junk, del) => {
        const doc = mutate(docs[name], pick, junk, del);
        return fn(lean, name)(doc) === fn(full, name)(doc);
      }),
    );
  });

  it.each(NAMES)('%s: refuses junk and says which rule and where, never a message (compile/validate.ts issuesToErrors)', (name) => {
    const validate = fn(lean, name);
    for (const junk of [null, 7, 'text', [], {}]) expect(validate(junk), String(junk)).toBe(false);
    expect(validate.errors?.length ?? 0).toBeGreaterThan(0);
    for (const e of validate.errors ?? []) {
      expect(typeof e.keyword).toBe('string');
      expect(typeof e.instancePath).toBe('string');
      expect((e as { message?: unknown }).message, 'no Ajv message in the shipped file').toBeUndefined();
    }
  });

  it('carries no schema notes and no Ajv message text, and nothing that evaluates', () => {
    const text = readFileSync(new URL('../../src/compile/generated/validators.browser.generated.js', import.meta.url), 'utf8');
    expect(text).not.toMatch(/"description":|"\$comment":|"examples":/);
    expect(text).not.toContain('Envelope only.'); // the first sentence of the screen-plan schema's description
    expect(text).not.toContain('must have required property');
    expect(text).not.toMatch(/new Function|\beval\(|\brequire\(/);
    const all = readFileSync(new URL('../../src/compile/generated/validators.generated.js', import.meta.url), 'utf8');
    expect(all).toContain('must have required property'); // the full file keeps its messages (the CLI prints them)
    expect(text.length).toBeLessThan(all.length * 0.8);
  });
});

describe('withoutNotes', () => {
  it('drops description, title, $comment and examples from a schema and from every sub-schema', () => {
    const schema = {
      title: 'T', description: 'D', $comment: 'C', examples: [1], type: 'object',
      properties: { a: { type: 'string', description: 'A' }, b: { allOf: [{ title: 'x', type: 'number' }], items: { description: 'i', type: 'integer' } } },
      $defs: { n: { description: 'N', type: 'null' } },
    };
    expect(withoutNotes(schema)).toEqual({
      type: 'object',
      properties: { a: { type: 'string' }, b: { allOf: [{ type: 'number' }], items: { type: 'integer' } } },
      $defs: { n: { type: 'null' } },
    });
  });

  it('keeps a property that is itself called "description" or "title", and values that merely look like notes', () => {
    const schema = {
      type: 'object',
      properties: { description: { type: 'string', description: 'about it' }, title: { type: 'string' } },
      required: ['description'],
      enum: [{ description: 'a value' }],
      const: { title: 'also a value' },
      default: { examples: ['kept'] },
    };
    expect(withoutNotes(schema)).toEqual({
      type: 'object',
      properties: { description: { type: 'string' }, title: { type: 'string' } },
      required: ['description'],
      enum: [{ description: 'a value' }],
      const: { title: 'also a value' },
      default: { examples: ['kept'] },
    });
  });

  it('leaves a value that is not a schema alone, and does not change its input', () => {
    expect(withoutNotes(null)).toBeNull();
    expect(withoutNotes('x')).toBe('x');
    expect(withoutNotes([1, 2])).toEqual([1, 2]);
    const input = { description: 'D', properties: { a: { title: 'T' } } };
    const before = JSON.stringify(input);
    withoutNotes(input);
    expect(JSON.stringify(input)).toBe(before);
  });
});
