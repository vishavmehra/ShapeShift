// The real sites/*/glossary.json files through the glossary validator (gaps AC-17, CN-29). Until this test
// only a hand-written fixture was validated, so the files and glossary.schema.json drifted apart unseen: the
// files carried "version": 1 and the schema forbade it. D-162 settled it: the schema now requires an integer
// `version` (CLAUDE.md section 4.6, every contract carries one). Both validators are used: the runtime-compiled
// one (the schema as it is on disk) and the generated standalone one the browser loads, so a schema change
// without `npm run validators` fails here as well as in `validators:check`.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { validateGlossary } from '../../src/compile/validate';
import type { ValidateFn } from '../../src/compile/validate';
import * as generated from '../../src/compile/generated/validators.generated';
import { validators } from './schemas';

type Json = Record<string, unknown>;
const sitesDir = new URL('../../../../sites/', import.meta.url);
const found = readdirSync(sitesDir, { withFileTypes: true })
  .filter((e) => e.isDirectory() && existsSync(new URL(`${e.name}/glossary.json`, sitesDir)))
  .map((e) => ({ site: e.name, json: JSON.parse(readFileSync(new URL(`${e.name}/glossary.json`, sitesDir), 'utf8')) as Json }));

const both: ReadonlyArray<readonly [string, ValidateFn]> = [
  ['schema on disk', validators.glossary],
  ['generated standalone', generated.glossary],
];
const errorsOf = (doc: unknown, v: ValidateFn): string[] => {
  const checked = validateGlossary(doc, v);
  return checked.ok ? [] : checked.errors.map((e) => e.detail);
};

describe('sites/*/glossary.json against glossary.schema.json', () => {
  it('finds the three site glossaries', () => {
    expect(found.map((f) => f.site)).toEqual(expect.arrayContaining(['hotel', 'steward', 'taxi']));
  });

  for (const [which, validate] of both) {
    for (const { site, json } of found) {
      it(`${site}: valid as shipped (${which})`, () => {
        expect(errorsOf(json, validate)).toEqual([]);
      });
    }
  }
});

describe('the version key of a glossary', () => {
  const hotel = found.find((f) => f.site === 'hotel')?.json ?? {};
  const without = (key: string): Json => Object.fromEntries(Object.entries(hotel).filter(([k]) => k !== key));

  for (const [which, validate] of both) {
    it(`is required, an integer and 1 (${which})`, () => {
      expect(errorsOf(hotel, validate)).toEqual([]);
      expect(errorsOf(without('version'), validate)).not.toEqual([]);
      for (const bad of [2, 0, '1', 1.5, null, true]) expect(errorsOf({ ...hotel, version: bad }, validate), String(bad)).not.toEqual([]);
    });
    it(`still rejects an extra key, so the schema stays strict (${which})`, () => {
      expect(errorsOf({ ...hotel, notes: 'x' }, validate)).not.toEqual([]);
    });
  }
});
