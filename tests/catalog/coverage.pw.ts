/**
 * The guard behind T-375: every custom element a packages/core/src/catalog/ss-*.ts file defines is named by at least one
 * spec (a *.pw.ts under packages/core/test/catalog or tests/), or by a row of tests/catalog/components.ts. A component that
 * no spec names fails here, with its name, so it cannot ship untested. Read from disk: this is a file check, so it runs
 * in one engine.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { ROWS } from './components';

const CATALOG = new URL('../../packages/core/src/catalog/', import.meta.url);
const SPEC_ROOTS = [new URL('../../packages/core/test/catalog/', import.meta.url), new URL('../', import.meta.url)];
const SKIPPED_DIRS = ['node_modules', 'dist', 'fixture'];

const listing = (dir: URL): string[] => readdirSync(dir, { recursive: true }).map((p) => p.replaceAll('\\', '/'));

/** The tags a catalog source file registers: `customElements.define('ss-x', ...)`. */
const definedIn = (file: string): string[] => [...readFileSync(new URL(file, CATALOG), 'utf8').matchAll(/customElements\.define\(\s*'(ss-[a-z-]+)'/g)].map((m) => m[1] ?? '');

test('every catalog component is named by a spec (or a row of the contract harness)', ({ browserName }) => {
  test.skip(browserName !== 'chromium', 'a file check: one engine is enough');
  const tags = listing(CATALOG).filter((f) => /^ss-[a-z-]+\.ts$/.test(f)).flatMap(definedIn);
  expect(tags.length, 'the scan found the catalog components').toBeGreaterThan(15);
  const specs = SPEC_ROOTS.flatMap((root) => listing(root).filter((f) => f.endsWith('.pw.ts') && !f.split('/').some((part) => SKIPPED_DIRS.includes(part))).map((f) => readFileSync(new URL(f, root), 'utf8')));
  expect(specs.length, 'the scan found the specs').toBeGreaterThan(10);
  const rows = new Set(ROWS.map((r) => r.tag));
  const untested = tags.filter((tag) => !rows.has(tag) && !specs.some((text) => text.includes(tag)));
  expect(untested, 'catalog components that no spec names').toEqual([]);
});

test('the check itself fails for a component nobody names (negative control)', () => {
  const specs = ['<ss-button>', "tag: 'ss-heading'"];
  expect(['ss-button', 'ss-heading', 'ss-ghost'].filter((tag) => !specs.some((text) => text.includes(tag)))).toEqual(['ss-ghost']);
});
