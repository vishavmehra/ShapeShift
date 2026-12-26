import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { buildSite } from '../src/build';
import type { BuildSet } from '../src/build';
import { run } from '../src/cli';
import { MODES, REFERENCE_VIEWPORTS } from '../src/config';
import { jsonText } from '../src/files';
import { catalogHashOf } from '../src/hash';
import { loadSite } from '../src/site-files';
import { HOTEL, captureIo, cleanTempSites, tempSite } from './helpers';

// Building and signing the whole hotel set is CPU work; a busy CI machine needs more than 5 s.
vi.setConfig({ testTimeout: 60_000 });

let set: BuildSet;
beforeAll(async () => {
  const built = await buildSite(await loadSite(HOTEL));
  if (!built.ok) throw new Error(`hotel must build: ${JSON.stringify(built.refusals)}`);
  set = built.set;
}, 120_000);
afterAll(cleanTempSites);

const buildsOf = (step: string): string[] => set.plans.filter((p) => p.step === step).flatMap((p) => p.for);

describe('build over the real hotel site', () => {
  it('covers every screen step in every mode at every reference viewport', () => {
    const screens = ['dates', 'nights', 'guests', 'choose_room', 'room_details', 'guest_details', 'review', 'result'];
    for (const step of screens) {
      for (const mode of MODES) {
        for (const v of REFERENCE_VIEWPORTS) {
          const label = `${mode}@${v.width}x${v.height}`;
          // The lean room page (D-156) shows a room's details on the list itself: that step has no screen of its own in lean.
          if (step === 'room_details' && mode === 'lean') expect(buildsOf(step), `${step} ${label}`).not.toContain(label);
          else expect(buildsOf(step), `${step} ${label}`).toContain(label);
        }
      }
    }
    // read, write and irreversible steps have no screen
    for (const step of ['search', 'policies', 'hold', 'quote', 'commit']) expect(buildsOf(step)).toEqual([]);
  });

  it('adds hold variants only to screens inside the hold window', () => {
    const held = (step: string): boolean => buildsOf(step).some((b) => b.includes('+hold('));
    expect(held('guest_details')).toBe(true);
    expect(held('review')).toBe(true);
    for (const step of ['dates', 'room_details', 'result']) expect(held(step)).toBe(false);
  });

  it('records the audit kind and marks every browser-only check as not run', () => {
    expect(set.audit).toBe('build-static');
    expect(set.browserOnly).toEqual(expect.arrayContaining(['I5 audit', 'axe', 'analytic']));
    for (const p of set.plans) expect(p.checks).toEqual({ axe: { violations: 0, incomplete: 1, rulesVersion: 'not-run' }, analytic: 'fail' });
  });

  it('lists each plan hash once, with the pages of a split step in order', () => {
    const hashes = set.plans.map((p) => p.planHash);
    expect(new Set(hashes).size).toBe(hashes.length);
    for (const h of hashes) expect(h).toMatch(/^[0-9a-f]{64}$/);
    const pages = set.plans.filter((p) => p.step === 'review' && p.for.every((f) => f.startsWith('one-step@390x844') && !f.includes('hold')));
    expect(pages.map((p) => p.page?.index)).toEqual([...pages.keys()]);
  });

  it('is deterministic: a second build is byte-identical', async () => {
    const again = await buildSite(await loadSite(HOTEL));
    if (!again.ok) throw new Error('second build failed');
    expect(jsonText(again.set)).toBe(jsonText(set));
  }, 120_000);
});

describe('catalogHash', () => {
  it('is JCS-based: key order does not matter, content does', () => {
    expect(catalogHashOf({ b: 1, a: [2, { d: 1, c: 2 }] })).toBe(catalogHashOf({ a: [2, { c: 2, d: 1 }], b: 1 }));
    expect(catalogHashOf({ a: 1 })).not.toBe(catalogHashOf({ a: 2 }));
    expect(set.catalogHash).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe('build refuses a screen that fails an invariant', () => {
  const hotelSpec = JSON.parse(readFileSync(join(HOTEL, 'shapeshift-spec.json'), 'utf8')) as {
    review: { review: { lines: { term: string; value: string }[] }[] };
  };

  it('I8: a review that drops the cleaning fee exits 3, names the step and writes nothing', async () => {
    const broken = structuredClone(hotelSpec);
    for (const g of broken.review.review) g.lines = g.lines.filter((l) => !l.value.endsWith('.cleaningFee'));
    const dir = tempSite(broken);
    const io = captureIo();
    const code = await run(['build', dir, '--no-search'], {}, io, process.cwd());
    expect(code).toBe(3);
    expect(io.errText()).toMatch(/step review, \w[\w-]*@\d+x\d+/);
    expect(io.errText()).toContain('I8');
    expect(existsSync(join(dir, 'attest'))).toBe(false);
  }, 120_000);

  it('a site folder that does not exist exits 1', async () => {
    const io = captureIo();
    expect(await run(['build', join(HOTEL, 'nope')], {}, io, process.cwd())).toBe(1);
    expect(io.errText()).toContain('site folder not found');
  });
});

describe('command line', () => {
  it('--help exits 0, no command exits 1, an unknown command or option exits 1', async () => {
    const help = captureIo();
    expect(await run(['--help'], {}, help, process.cwd())).toBe(0);
    expect(help.outText()).toContain('shapeshift build');
    expect(await run([], {}, captureIo(), process.cwd())).toBe(1);
    const bad = captureIo();
    expect(await run(['frobnicate'], {}, bad, process.cwd())).toBe(1);
    expect(bad.errText()).toContain('unknown command');
    expect(await run(['build', '--bogus'], {}, captureIo(), process.cwd())).toBe(1);
  });

  it('a site copy key that the engine already defines is an error, not an override', async () => {
    const core = JSON.parse(readFileSync(join(HOTEL, '..', '..', 'packages', 'core', 'src', 'copy', 'en.json'), 'utf8')) as Record<string, unknown>;
    const key = Object.keys(core).find((k) => k !== 'meta');
    if (key === undefined) throw new Error('engine copy has no keys');
    const dir = tempSite();
    const site = JSON.parse(readFileSync(join(dir, 'copy', 'en.json'), 'utf8')) as Record<string, unknown>;
    writeFileSync(join(dir, 'copy', 'en.json'), JSON.stringify({ ...site, [key]: core[key] }));
    const io = captureIo();
    expect(await run(['build', dir, '--no-search'], {}, io, process.cwd())).toBe(1);
    expect(io.errText()).toContain('defined by the site and the engine');
  });
});
