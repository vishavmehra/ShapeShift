import { cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { CopyTableFile } from '../../core/src/types';
import { buildSite } from '../src/build';
import type { BuildOutcome } from '../src/build';
import { run } from '../src/cli';
import { readHindi } from '../src/hindi';
import { judge, readable, seenIn } from '../src/hindi-read';
import type { Known } from '../src/hindi-read';
import { loadHindiCopy, loadSite } from '../src/site-files';
import type { SiteInputs } from '../src/site-files';
import { HOTEL, captureIo, cleanTempSites, tempSite } from './helpers';

// T-634: the Hindi-only reader. Each plan is drawn in Hindi, the Latin letters are taken out, and every control must keep something to read.
vi.setConfig({ testTimeout: 240_000, hookTimeout: 240_000 });
afterAll(cleanTempSites);

const NAME: Known = { text: 'Garden room', reason: 'name' };
const DATA: Known = { text: 'Sample name 1', reason: 'data' };

describe('what is readable without Latin letters', () => {
  it('a Devanagari letter, a digit or the rupee sign is; Latin words and marks are not', () => {
    expect(readable('मदद')).toBe(true);
    expect(readable('Step 3 of 5')).toBe(true);
    expect(readable('\u20B94,500')).toBe(true);
    expect(readable('Help')).toBe(false);
    expect(readable('- / ( )')).toBe(false);
    expect(readable('')).toBe(false);
  });

  it('a known name or data value is a finding, never a failure; any other Latin-only text fails', () => {
    expect(judge('Garden room', [NAME])).toEqual({ kind: 'finding', reason: 'name' });
    // A digit inside a data value is not something a reader can use: the value comes out first.
    expect(judge('Sample name 1', [DATA])).toEqual({ kind: 'finding', reason: 'data' });
    expect(judge('Continue', [NAME, DATA])).toEqual({ kind: 'fail' });
    expect(judge('Garden room Continue', [NAME])).toEqual({ kind: 'fail' }); // a Latin word beyond the known one
    expect(judge('Garden room 2', [NAME])).toEqual({ kind: 'ok' }); // a digit that is the copy's own is readable
    expect(judge('\u0915\u092E\u0930\u093E Garden room', [NAME])).toEqual({ kind: 'ok' });
  });

  it('finds the words of controls and headings, the data-made ones too', () => {
    const tree = {
      tag: 'div',
      attrs: {},
      children: [
        { tag: 'ss-heading', attrs: { text: 'H' } },
        { tag: 'ss-button', attrs: { label: 'B' } },
        { tag: 'ss-choice-list', attrs: { legend: 'L' }, props: { items: [{ value: 'a', label: 'O' }] } },
        { tag: 'ss-choice-cards', attrs: {}, props: { items: [{ title: 'T', lines: ['x'], button: 'C' }] } },
        { tag: 'ss-review', attrs: {}, props: { groups: [{ id: 'g', lines: [], changeLabel: 'G' }] } },
        { tag: 'ss-text-block', attrs: { text: 'not a control' } },
      ],
    };
    expect(seenIn(tree).map((s) => `${s.kind}:${s.text}`)).toEqual(['heading:H', 'button:B', 'choice:L', 'option:O', 'card:T', 'button:C', 'change:G']);
  });
});

describe('every plan of the hotel, in Hindi', () => {
  let site: SiteInputs;
  let built: Extract<BuildOutcome, { ok: true }>;
  let hindi: CopyTableFile;
  beforeAll(async () => {
    site = await loadSite(HOTEL);
    const outcome = await buildSite(site);
    if (!outcome.ok) throw new Error('hotel must build');
    built = outcome;
    const copy = loadHindiCopy(HOTEL);
    if (copy === undefined) throw new Error('hotel has Hindi copy');
    hindi = copy;
  });

  it('draws every plan in each mode and loses nothing; the Latin-only items are findings that come from the site data', () => {
    const report = readHindi(site, hindi, built.jobs);
    expect(report.failures).toEqual([]);
    expect(report.drawn).toBeGreaterThanOrEqual(built.set.plans.length);
    expect(report.read).toBeGreaterThan(report.drawn);
    expect(report.findings.length).toBeGreaterThan(0);
    expect(report.findings.every((f) => f.reason === 'data' || f.reason === 'name')).toBe(true);
    expect(report.findings.some((f) => f.step === 'room_details' && f.kind === 'heading')).toBe(true); // "Garden room"
  });

  it('a planted Latin-only button and a planted Latin-only Help label fail, with where they are', () => {
    const table = hindi as unknown as Record<string, Record<string, unknown>>;
    const planted = { ...table, 'action.continue.label': { ...table['action.continue.label'], text: 'Continue' }, 'help.label': { ...table['help.label'], text: 'Help' } } as unknown as CopyTableFile;
    const report = readHindi(site, planted, built.jobs);
    const kinds = new Set(report.failures.map((f) => f.kind));
    expect(kinds.has('button')).toBe(true);
    expect(kinds.has('help')).toBe(true); // chrome: the Help footer is read too
    expect(report.failures.every((f) => ['Continue', 'Help'].includes(f.text))).toBe(true);
    expect(report.failures.length).toBeGreaterThan(0);
  });

  it('a Hindi table that lacks a key a plan needs is a failure, never a silent pass', () => {
    const without = Object.fromEntries(Object.entries(hindi).filter(([key]) => key !== 'help.label')) as unknown as CopyTableFile;
    const report = readHindi(site, without, built.jobs);
    expect(report.failures.some((f) => f.kind === 'unrenderable')).toBe(true);
    expect(report.drawn).toBe(0);
  });
});

describe('shapeshift hindi', () => {
  const withHindi = (mutate?: (text: string) => string): string => {
    const dir = tempSite();
    mkdirSync(join(dir, 'copy'), { recursive: true });
    cpSync(join(HOTEL, 'copy', 'hi.json'), join(dir, 'copy', 'hi.json'));
    if (mutate) writeFileSync(join(dir, 'copy', 'hi.json'), mutate(readFileSync(join(dir, 'copy', 'hi.json'), 'utf8')));
    return dir;
  };

  it('writes attest/hindi.json and exits 0 on the hotel; exits 2 when a control loses everything; says so without a Hindi table', async () => {
    const ok = withHindi();
    const io = captureIo();
    expect(await run(['hindi', ok], {}, io, process.cwd())).toBe(0);
    const file = JSON.parse(readFileSync(join(ok, 'attest', 'hindi.json'), 'utf8')) as { v: number; failures: unknown[]; findings: unknown[] };
    expect(file).toMatchObject({ v: 1, failures: [] });
    expect(file.findings.length).toBeGreaterThan(0);
    expect(io.outText()).toContain('not failures');

    // The site's own table says "Undo" where it should say "वापस लें".
    const bad = withHindi((t) => t.replace(/("action\.undo\.label":\s*\{\s*"text":\s*")[^"]*(")/, '$1Undo$2'));
    const failing = captureIo();
    expect(await run(['hindi', bad], {}, failing, process.cwd())).toBe(2);
    expect(failing.outText()).toContain('Undo');
    expect(existsSync(join(bad, 'attest', 'hindi.json'))).toBe(true);

    const none = captureIo();
    expect(await run(['hindi', tempSite()], {}, none, process.cwd())).toBe(1);
    expect(none.outText()).toContain('copy/hi.json');
  });
});
