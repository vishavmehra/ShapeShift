// tools/lib/perf-wording.mjs: public text may name speed only with a measured figure (performance.md 9M, T-360). These tests check the check:
// a bare boast fails in each kind of file, a figure or "measured" lets it pass, a package name and a quoted provider are not claims, and the
// repository as it stands is clean.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { copyTexts, htmlText, perfWording, unmeasured } from '../lib/perf-wording.mjs';

const repo = resolve(fileURLToPath(new URL('../../', import.meta.url)));
const roots = [];
/** A small repository: a README, one site with a page and a copy table, and the engine's English table. */
function tree({ readme = 'Plain words.', page = '<p>Plain words.</p>', copy = { a: { text: 'Plain words.' } } } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'perf-wording-'));
  roots.push(root);
  mkdirSync(join(root, 'sites/demo/copy'), { recursive: true });
  mkdirSync(join(root, 'packages/core/src/copy'), { recursive: true });
  writeFileSync(join(root, 'README.md'), readme);
  writeFileSync(join(root, 'sites/demo/agent-manifest.json'), '{}');
  writeFileSync(join(root, 'sites/demo/index.html'), page);
  writeFileSync(join(root, 'sites/demo/copy/public.en.json'), JSON.stringify(copy));
  writeFileSync(join(root, 'packages/core/src/copy/en.json'), JSON.stringify({ meta: { locale: 'en' } }));
  return root;
}
afterAll(() => roots.forEach((r) => rmSync(r, { recursive: true, force: true })));

describe('unmeasured', () => {
  it('flags a speed word with no figure', () => {
    expect(unmeasured('It is fast.')).toHaveLength(1);
    expect(unmeasured('Answers arrive instantly. Nothing else here.')).toHaveLength(1);
    expect(unmeasured('A real-time layout.')).toHaveLength(1);
  });
  it('lets a figure or the word measured stand beside the claim', () => {
    expect(unmeasured('The first screen is up in 400 ms.')).toEqual([]);
    expect(unmeasured('A fast change: measured on a laptop.')).toEqual([]);
    expect(unmeasured('Fast at the 95th percentile.')).toEqual([]);
    expect(unmeasured('Faster by 3x on one page.')).toEqual([]);
  });
  it('does not take a word that merely contains one, or a package name', () => {
    expect(unmeasured('Breakfast is served until ten.')).toEqual([]);
    expect(unmeasured('fast-uri 3.1.9')).toEqual([]);
    expect(unmeasured('Sized for how you tap: quick taps.')).toEqual([]);
  });
  it('lets a quoted provider phrase pass, and only that phrase', () => {
    expect(unmeasured('It may train helper models that make its service faster, unless you opt out.')).toEqual([]);
    expect(unmeasured('Our service is faster.')).toHaveLength(1);
  });
  it('a digit with no unit is not a measurement', () => {
    expect(unmeasured('It is 5 times fast.')).toHaveLength(1);
  });
});

describe('text readers', () => {
  it('htmlText drops tags, scripts and styles and decodes an apostrophe', () => {
    expect(htmlText("<style>.fast{}</style><p>Nebius&#39;s <b>terms</b></p><script>var fast=1</script>")).toBe(" Nebius's terms ");
  });
  it('copyTexts reads only the text values, not keys or meta', () => {
    expect(copyTexts(JSON.stringify({ meta: { text: 'fast' }, 'why.pointer.faster': { text: 'Sized for you.' }, n: 3 }))).toEqual(['Sized for you.']);
  });
});

describe('perfWording over a repository', () => {
  it('is clean when every file is plain', () => {
    expect(perfWording(tree())).toEqual([]);
  });
  it('finds a boast in the README, a page and a copy table, each named by its file', () => {
    const found = perfWording(tree({ readme: 'It is blazing.', page: '<main><p>Instant answers.</p></main>', copy: { a: { text: 'So fast.' } } }));
    expect(found.map((f) => f.file).sort()).toEqual(['README.md', 'sites/demo/copy/public.en.json', 'sites/demo/index.html']);
  });
  it('never prints a whole sentence, only its first eight words', () => {
    const [hit] = perfWording(tree({ readme: 'One two three four five six seven eight nine ten is fast.' }));
    expect(hit?.start).toBe('One two three four five six seven eight');
  });
  it('skips the licences page, whose package names carry the word', () => {
    const root = tree();
    writeFileSync(join(root, 'sites/demo/licenses.html'), '<th>fast-deep-equal</th><p>Instant.</p>');
    expect(perfWording(root)).toEqual([]);
  });
});

describe('this repository', () => {
  it('says nothing about speed it has not measured', () => {
    expect(perfWording(repo)).toEqual([]);
  });
});
