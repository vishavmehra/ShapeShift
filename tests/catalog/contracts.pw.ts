/**
 * T-448 (docs/testing.md §10J): the contract test matrix, one row per contract. Every JSON contract in packages/core/schemas
 * must be named by at least one test, so a schema that no test reads fails here, with its name. A test names a contract by its
 * file ("flow-graph.schema.json", "schemas/flow-graph") or by a call of the validator the build generates for it (flowGraph(...)). Read from
 * disk: a file check, so it runs in one engine.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';

const SCHEMAS = new URL('../../packages/core/schemas/', import.meta.url);
const TEST_ROOTS = ['../../packages/core/test/', '../../packages/cli/test/', '../../packages/proxy/test/', '../../tools/test/', '../'].map((p) => new URL(p, import.meta.url));
const SKIPPED = ['node_modules', 'dist', 'generated', 'fixture'];

const listing = (dir: URL): string[] => readdirSync(dir, { recursive: true }).map((p) => p.replaceAll('\\', '/'));
const camel = (name: string): string => name.replace(/-(\w)/g, (_, c: string) => c.toUpperCase());

/** The text of every test file that exists, so a missing package folder is not an error. */
function testTexts(): string[] {
  return TEST_ROOTS.flatMap((root) => {
    try {
      return listing(root)
        .filter((f) => /\.(test|spec|pw)\.[mc]?[jt]s$/.test(f) && !f.endsWith('contracts.pw.ts') && !f.split('/').some((part) => SKIPPED.includes(part)))
        .map((f) => readFileSync(new URL(f, root), 'utf8'));
    } catch {
      return [];
    }
  });
}

/** True when a test's text names the contract: its file, its schemas/ path, or its generated validator. */
const names = (text: string, base: string): boolean =>
  text.includes(`${base}.schema`) || text.includes(`schemas/${base}`) || new RegExp(`\\b${camel(base)}\\(`).test(text);

const bases = listing(SCHEMAS).filter((f) => f.endsWith('.schema.json')).map((f) => f.replace(/\.schema\.json$/, ''));

test.describe('every contract has a test that names it', () => {
  const texts = testTexts();
  test('the scan found the schemas and the tests', ({ browserName }) => {
    test.skip(browserName !== 'chromium', 'a file check: one engine is enough');
    expect(bases.length, 'schemas found').toBeGreaterThan(8);
    expect(texts.length, 'test files found').toBeGreaterThan(50);
  });
  for (const base of bases) {
    test(`${base}.schema.json`, ({ browserName }) => {
      test.skip(browserName !== 'chromium', 'a file check: one engine is enough');
      expect(texts.some((text) => names(text, base)), `no test names the contract ${base}`).toBe(true);
    });
  }
  test('negative control: a contract nobody names is reported', ({ browserName }) => {
    test.skip(browserName !== 'chromium', 'a file check: one engine is enough');
    const sample = ["import schema from 'schemas/flow-graph.schema.json'", 'if (!flowGraph(x)) throw new Error()'];
    expect(['flow-graph', 'profile-ghost'].filter((b) => !sample.some((t) => names(t, b)))).toEqual(['profile-ghost']);
  });
});
