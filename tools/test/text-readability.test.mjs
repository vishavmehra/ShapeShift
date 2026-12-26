// tools/lib/readability.mjs and tools/text-readability.mjs (gap T-531, docs/content.md 11B): the score is a guide, the script reports and never
// fails a build unless asked (--strict).
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { flesch, longestSentence, sentencesOf, stripPlaceholders, syllables } from '../lib/readability.mjs';

const tools = join(dirname(fileURLToPath(import.meta.url)), '..');
const scratch = [];
afterEach(() => scratch.splice(0).forEach((dir) => rmSync(dir, { recursive: true, force: true })));

describe('readability helpers', () => {
  it('counts syllables roughly: silent e, -ed, numbers', () => {
    expect(['cat', 'make', 'booked', '12'].map(syllables)).toEqual([1, 1, 1, 1]);
    expect(['water', 'table', 'hotel'].map(syllables)).toEqual([2, 2, 2]);
  });
  it('scores short plain copy as easy and dense legal copy as hard', () => {
    expect(flesch('The cat sat on the mat.')).toBeGreaterThan(90);
    expect(flesch('Notwithstanding the aforementioned contractual obligations, cancellation incurs administrative charges.')).toBeLessThan(30);
    expect(flesch('')).toBeNull();
  });
  it('treats a placeholder as one short word and splits sentences on stops and newlines', () => {
    expect(stripPlaceholders('⟦N1⟧ nights for ⟦P1⟧')).toBe('x nights for x');
    expect(sentencesOf('One two. Three four five!\nSix')).toEqual(['One two', 'Three four five', 'Six']);
    expect(longestSentence('One two. Three four five.')).toBe(3);
    expect(longestSentence('')).toBe(0);
  });
});

describe('text-readability.mjs', () => {
  const tree = (en) => {
    const dir = mkdtempSync(join(tmpdir(), 'ss-read-'));
    scratch.push(dir);
    mkdirSync(join(dir, 'packages/core/src/copy'), { recursive: true });
    writeFileSync(join(dir, 'packages/core/src/copy/en.json'), JSON.stringify(en));
    return dir;
  };
  const run = (dir, ...args) => {
    const r = spawnSync(process.execPath, [join(tools, 'text-readability.mjs'), '--root', dir, ...args], { encoding: 'utf8' });
    return { code: r.status, out: `${r.stdout}${r.stderr}` };
  };
  const easy = { meta: { locale: 'en-IN', version: 1 }, 'a.title': { text: 'Book a room' }, 'a.title.plain': { text: 'Pick a day.' } };
  const hard = {
    ...easy,
    'b.long': { text: 'Notwithstanding the aforementioned contractual obligations, cancellation incurs administrative charges.' },
    'b.long.plain': { text: 'Notwithstanding the aforementioned contractual obligations, cancellation incurs substantial administrative charges and the guest must pay them without any further notice whatsoever.' },
  };
  it('reports ok for easy copy and exits 0', () => {
    const r = run(tree(easy));
    expect(r.code).toBe(0);
    expect(r.out).toMatch(/ok .* standard: .* target 60 or more/);
    expect(r.out).toMatch(/ok .* plain: .* target 70 or more/);
    expect(r.out).toMatch(/0 target\(s\) missed/);
  });
  it('reports LOW for hard copy, still exits 0, and exits 1 with --strict', () => {
    const dir = tree(hard);
    const r = run(dir);
    expect(r.code).toBe(0);
    expect(r.out).toMatch(/LOW .* standard:/);
    expect(r.out).toMatch(/LOW .* plain sentences: 1 over 15 words \(b\.long\.plain\)/);
    expect(run(dir, '--strict').code).toBe(1);
  });
  it('fails when no table is found, so a wrong --root cannot pass', () => {
    const empty = mkdtempSync(join(tmpdir(), 'ss-read-empty-'));
    scratch.push(empty);
    const r = run(empty);
    expect(r.code).toBe(1);
    expect(r.out).toMatch(/no English copy table found/);
  });
});
