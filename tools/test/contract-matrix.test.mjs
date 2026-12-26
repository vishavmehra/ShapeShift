// Contract test matrix (gap T-448, docs/api-contracts.md): one row per contract. Every JSON schema in packages/core/schemas must be named by at least one
// test somewhere in the repository, so a new contract cannot ship with no test that touches it. A schema is "named" by its file stem (audit-record), its
// camelCase (auditRecord) or its PascalCase (AuditRecord): the tests use the file name, the generated validator or the type. Reads files only.
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { collect } from '../lib/static-scan.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const self = fileURLToPath(import.meta.url);
const stems = readdirSync(join(root, 'packages/core/schemas'))
  .filter((f) => f.endsWith('.schema.json'))
  .map((f) => f.replace(/\.schema\.json$/, ''));
const camel = (stem) => stem.replace(/-(\w)/g, (_, c) => c.toUpperCase());
const pascal = (stem) => camel(stem).replace(/^\w/, (c) => c.toUpperCase());

const testDirs = ['packages/core/test', 'packages/cli/test', 'packages/proxy/test', 'tools/test', 'tests', 'deploy/test'].map((d) => join(root, d));
const siteTests = readdirSync(join(root, 'sites'), { withFileTypes: true })
  .filter((e) => e.isDirectory())
  .map((e) => join(root, 'sites', e.name, 'test'));
const files = collect([...testDirs, ...siteTests].filter((p) => p !== undefined), {
  exts: ['.ts', '.mjs', '.js', '.cjs'],
  skip: ['node_modules', 'test-results', '__transcripts__'],
}).files.filter((f) => f !== self);
const texts = files.map((file) => ({ file: relative(root, file).replace(/\\/g, '/'), text: readFileSync(file, 'utf8') }));

describe('contract test matrix', () => {
  it('finds the schemas and the tests it reads (a wrong path cannot pass)', () => {
    expect(stems.length).toBeGreaterThanOrEqual(10);
    expect(texts.length).toBeGreaterThan(100);
  });
  it.each(stems)('%s is named by at least one test', (stem) => {
    const names = [stem, camel(stem), pascal(stem)];
    const hits = texts.filter(({ text }) => names.some((n) => text.includes(n))).map(({ file }) => file);
    expect(hits, `no test names ${names.join(', ')}: add the contract to a test in packages/core/test`).not.toHaveLength(0);
  });
});
