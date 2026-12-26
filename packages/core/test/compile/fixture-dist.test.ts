// B-103 (gap T-559): two Playwright suites whose global setup empties and rebuilds the SAME folder break each other when they run
// together (one sees `window.ssRender is undefined` while the other deletes the bundle). Each suite must clear a folder of its own, and
// no folder may sit inside another suite's. Two runs of the SAME suite at once still race on their own folder: that stays a rule for the
// operator (a second run takes its own SS_E2E_PORT_BASE, or waits) and tools/final-pass.mjs runs the suites one at a time.
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

interface Setup {
  file: string;
  source: string;
}

/** The folders a global setup empties: every rmSync(`${dir}/<folder>`), `dir` being the folder of the Playwright config beside it. */
export const clearedFolders = (s: Setup): string[] => [...s.source.matchAll(/rmSync\(`\$\{dir\}\/([^`]+)`/g)].map((m) => resolve(dirname(s.file), m[1] as string));

const inside = (inner: string, outer: string): boolean => {
  const r = relative(outer, inner);
  return r === '' || (!r.startsWith('..') && !isAbsolute(r));
};

/** Pairs of setups where one empties the other's folder, or a folder inside it. */
export function collisions(setups: readonly Setup[]): string[] {
  const out: string[] = [];
  setups.forEach((a, i) => {
    for (const b of setups.slice(i + 1)) {
      for (const x of clearedFolders(a)) {
        for (const y of clearedFolders(b)) if (inside(x, y) || inside(y, x)) out.push(`${a.file} and ${b.file} both empty ${x}`);
      }
    }
  });
  return out;
}

const REPO = fileURLToPath(new URL('../../../../', import.meta.url));
const real = (): Setup[] =>
  ['packages/core/test', 'tests']
    .flatMap((root) => readdirSync(join(REPO, root), { recursive: true, encoding: 'utf8' }).map((f) => join(REPO, root, f)))
    .filter((f) => f.endsWith(`${sep}global-setup.ts`) && !f.includes('node_modules'))
    .map((file) => ({ file, source: readFileSync(file, 'utf8') }));

describe('Playwright suites with their own fixture folder (B-103, T-559)', () => {
  it('finds the render, audit and input setups, each emptying a folder (the check sees something)', () => {
    const folders = real().flatMap(clearedFolders);
    expect(folders.length).toBeGreaterThanOrEqual(3);
    for (const name of ['compile', 'audit', 'input']) expect(folders.some((f) => f.includes(`${sep}${name}${sep}fixture${sep}dist`)), name).toBe(true);
  });

  it('no two global setups empty the same folder or one inside the other', () => {
    expect(collisions(real())).toEqual([]);
  });

  it('negative: two setups that empty one folder are reported, and so is a folder inside another', () => {
    const a = { file: '/r/a/global-setup.ts', source: 'rmSync(`${dir}/fixture/dist`, {})' };
    expect(collisions([a, { file: '/r/a/other/global-setup.ts', source: 'rmSync(`${dir}/../fixture/dist`, {})' }])).toHaveLength(1);
    expect(collisions([a, { file: '/r/a/global-setup2.ts', source: 'rmSync(`${dir}/fixture/dist/css`, {})' }])).toHaveLength(1);
    expect(collisions([a, { file: '/r/b/global-setup.ts', source: 'rmSync(`${dir}/fixture/dist`, {})' }])).toEqual([]);
  });
});
