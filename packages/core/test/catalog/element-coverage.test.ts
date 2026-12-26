// Independent check (B13, verifier; T-375): l0-coverage.test.ts only looks at the files in src/catalog/ and only that the
// named suite EXISTS. This looks at every `ss-*` element defined anywhere in the engine (catalog, input/controls, ...) and
// at what the named suite says: some browser suite (Playwright, so three engines) must mention the tag, and the suite the
// L0 table names for a tag must mention it too. A tag with no browser test, or a table row pointing at the wrong suite,
// fails here with the tag and the path.
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { L0, OWN_SUITE } from './l0-components';

const ROOT = new URL('../../../../', import.meta.url);
const read = (path: string): string => readFileSync(new URL(path, ROOT), 'utf8');
const walk = (dir: string, keep: (path: string) => boolean): string[] => {
  const base = new URL(`${dir.replace(/\/$/, '')}/`, ROOT);
  if (!existsSync(base)) return [];
  const out: string[] = [];
  for (const entry of readdirSync(base, { withFileTypes: true })) {
    if (entry.name === 'dist' || entry.name === 'node_modules') continue;
    const path = `${dir.replace(/\/$/, '')}/${entry.name}`;
    if (entry.isDirectory()) out.push(...walk(path, keep));
    else if (keep(entry.name)) out.push(path);
  }
  return out;
};

/** Every tag a `customElements.define('ss-...')` call names anywhere under packages/core/src. */
const DEFINED = [
  ...new Set(
    walk('packages/core/src', (p) => p.endsWith('.ts') && !p.endsWith('.d.ts')).flatMap((file) =>
      [...read(file).matchAll(/customElements\.define\(\s*'(ss-[a-z-]+)'/g)].map((m) => m[1] as string),
    ),
  ),
].sort();

/** The Playwright suites (one per engine in each config's projects): where a browser test of an element lives. */
const BROWSER = [
  ...walk('tests', (p) => /\.(pw|spec)\.ts$/.test(p)),
  ...walk('packages/core/test', (p) => /\.pw\.ts$/.test(p)),
];
const mentions = (file: string, tag: string): boolean => read(file).includes(tag);

describe('every ss-* element is exercised by a browser suite (T-375)', () => {
  it('the engine defines the elements this test is about (guard against an empty scan)', () => {
    expect(DEFINED).toEqual(expect.arrayContaining(['ss-button', 'ss-log', 'ss-progress', 'ss-undo', 'ss-help', 'ss-trust', 'ss-onboard', 'ss-preferences', 'ss-dialog-talk']));
    expect(BROWSER.length).toBeGreaterThan(20);
  });

  it('each defined tag is named by at least one Playwright suite', () => {
    const untested = DEFINED.filter((tag) => !BROWSER.some((file) => mentions(file, tag)));
    expect(untested).toEqual([]);
  });

  it('a tag the check misses would be reported: a made-up tag is mentioned nowhere (negative)', () => {
    expect(BROWSER.some((file) => mentions(file, 'ss-not-an-element-b13'))).toBe(false);
  });
});

describe('the L0 table points each element at a suite that is about it', () => {
  it('every row names a suite that mentions its tag', () => {
    const wrong = L0.filter((row) => !mentions(row.suite, row.tag)).map((row) => `${row.tag} -> ${row.suite}`);
    expect(wrong).toEqual([]);
  });

  // B13-F04 (closed): OWN_SUITE once sent `ss-log` to `tests/head`, which never mentions it. l0-coverage.test.ts only checks
  // the path exists, so a wrong-but-real folder passed; this checks the suite is about the tag.
  const own = Object.entries(OWN_SUITE);
  const isWrong = ([tag, where]: [string, string]): boolean => {
    const files = where.endsWith('.ts') ? [where] : walk(where, (p) => p.endsWith('.ts'));
    return !files.some((file) => existsSync(new URL(file, ROOT)) && mentions(file, tag));
  };

  it('every own-suite entry that is a file or a folder about it mentions its tag', () => {
    const wrong = own.filter(isWrong).map(([tag, where]) => `${tag} -> ${where}`);
    expect(wrong).toEqual([]);
  });

  it('ss-log is mapped to a suite that is about it (B13-F04)', () => {
    const entry = own.find((e) => e[0] === 'ss-log');
    expect(entry).toBeDefined();
    expect(isWrong(entry as [string, string])).toBe(false);
  });
});
