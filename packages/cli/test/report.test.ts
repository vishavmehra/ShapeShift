import { createRequire } from 'node:module';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from '@playwright/test';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { AXE_TAGS_CI } from '../../core/src/audit/axe-runner';
import { buildSite } from '../src/build';
import { run } from '../src/cli';
import { writeJson } from '../src/files';
import { REPORT_COPY, makeTranslate } from '../src/report-copy';
import { renderReport } from '../src/report-html';
import type { ReportData } from '../src/report-model';
import { loadSite } from '../src/site-files';
import { HOTEL, captureIo, cleanTempSites, tempDir, tempSite } from './helpers';

vi.setConfig({ testTimeout: 120_000 });
afterAll(cleanTempSites);

const FULL: ReportData = {
  site: 'Seabreeze <b>"Inn"</b> & Co',
  audit: 'browser-sandbox',
  catalogVersion: '1.2.0',
  catalogHash: 'abcdef012345',
  screens: 57,
  passing: 55,
  classes: [
    { label: 'lean@390x844', screens: 20, pass: 20, fail: 0 },
    { label: 'large-simple@1280x800', screens: 37, pass: 35, fail: 2 },
  ],
  failures: [
    { step: 'review', builds: ['large-simple@1280x800'], why: 'color-contrast, <img src=x onerror=alert(1)>' },
    { step: 'result', builds: ['lean@390x844+hold(x)'], why: undefined },
  ],
  signed: { total: 57, valid: 57, passing: 55, keyId: 'ss-2027-01' },
  floor: {
    v: 1,
    site: 'hotel',
    engine: 'axe-core 4.11.0',
    viewports: ['390x844', '1280x800'],
    pages: [
      { page: 'index.html', violations: [{ rule: 'color-contrast', impact: 'serious', nodes: 3 }], incomplete: ['aria-hidden-focus'] },
      { page: 'rooms.html', violations: [], incomplete: [] },
    ],
  },
  regression: {
    v: 1,
    seed: 7,
    evalsPerStep: 500,
    trials: 8,
    note: 'not-human-outcomes',
    niches: 320,
    agents: ['pointer', 'head', 'memory', 'reader'].map((agent) => ({
      agent: agent as 'pointer',
      unit: agent === 'reader' ? ('steps' as const) : ('ms' as const),
      points: [4, 24].map((param) => ({
        param: agent === 'reader' ? null : param,
        completion: { shaped: 0.953, solver: 0.953, aa: 0.75 },
        effort: { shaped: 1650.5, solver: 1660.25, aa: 2500 },
        ratio: { aa: 0.66, solver: 0.99 },
      })),
    })),
  },
  debt: [
    { mode: 'lean', screens: 6, mostWords: 33, mostStep: 'review', meanWords: 14.5 },
    { mode: 'one-step', screens: 12, mostWords: 21, mostStep: '<b>x</b>', meanWords: 9 },
  ],
};
const ALLOWED_TAGS = new Set(['html', 'head', 'meta', 'title', 'link', 'body', 'main', 'h1', 'h2', 'p', 'section', 'dl', 'dt', 'dd', 'ul', 'li', 'div', 'table', 'caption', 'thead', 'tbody', 'tr', 'th', 'td']);
const BARE: ReportData = { ...FULL, audit: 'build-static', signed: undefined, floor: undefined, regression: undefined, debt: undefined, failures: [], passing: 57 };

/** The page as text with every `⟦key⟧` a copy key, so what is left is data. */
function recorded(d: ReportData): { html: string; keys: string[] } {
  const keys: string[] = [];
  const html = renderReport(d, (key, values) => {
    makeTranslate()(key, values); // throws on a key the table lacks or a value the call did not give
    keys.push(key);
    return `\u27e6${key}\u27e7`;
  });
  return { html, keys };
}

describe('the report page is made of copy keys and escaped data', () => {
  it.each([['full', FULL], ['bare', BARE]])('%s: every key exists, and no other visible text is left', (_n, d) => {
    const { html, keys } = recorded(d);
    expect(keys.length).toBeGreaterThan(20);
    for (const key of keys) expect(REPORT_COPY[key], key).toBeDefined();
    let text = html.replace(/<[^>]*>/g, ' ').replace(/\u27e6[^\u27e7]*\u27e7/g, ' ');
    const data = [d.site, ...(d.debt?.map((m) => m.mostStep) ?? []), d.catalogVersion, d.catalogHash, ...d.classes.map((c) => c.label), ...d.failures.flatMap((f) => [f.step, ...f.builds, f.why ?? '']), ...(d.floor?.pages.flatMap((p) => [p.page, ...p.incomplete, ...p.violations.flatMap((v) => [v.rule, v.impact])]) ?? [])];
    for (const s of data.sort((a, b) => b.length - a.length)) text = text.split(s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')).join(' ');
    expect(text.replace(/[\d\s.]+/g, '')).toBe('');
  });

  it('data is escaped; there is no script, style, inline style or outside address', () => {
    const html = renderReport(FULL, makeTranslate());
    const tags = new Set([...html.matchAll(/<\/?([a-z0-9]+)/gi)].map((m) => m[1]));
    expect([...tags].filter((t) => !ALLOWED_TAGS.has(t as string))).toEqual([]);
    expect(html).not.toMatch(/\sstyle=/i);
    expect(html).toContain('&lt;b&gt;&quot;Inn&quot;&lt;/b&gt; &amp; Co');
    expect(html.match(/https?:\/\//g) ?? []).toEqual([]);
    expect(html.match(/<h1>/g)).toHaveLength(1);
    expect(html).toContain('<html lang="en">');
  });

  it('the wording never claims compliance', () => {
    const sentences = Object.values(REPORT_COPY).join(' ');
    expect(sentences).not.toMatch(/\bis (fully )?(compliant|accessible|conformant)\b|\bcomplies\b|\bpasses WCAG\b/i);
    expect(REPORT_COPY['report.limits.notCompliance']).toMatch(/not a statement of conformance/);
  });

  it('a missing copy key or value fails loudly (a typo cannot reach a reader)', () => {
    const t = makeTranslate({ a: 'x {n}' });
    expect(() => t('b')).toThrow(/missing/);
    expect(() => t('a')).toThrow(/needs \{n\}/);
    expect(t('a', { n: 3 })).toBe('x 3');
  });
});

describe('the report command', () => {
  it('writes index.html and report.css beside the attest files; exit 1 with no build.json', async () => {
    const dir = tempSite();
    const none = captureIo();
    expect(await run(['report', dir], {}, none, process.cwd())).toBe(1);
    const built = await buildSite(await loadSite(HOTEL));
    if (!built.ok) throw new Error('hotel must build');
    writeJson(join(dir, 'attest', 'build.json'), built.set);
    const io = captureIo();
    expect(await run(['report', dir], {}, io, process.cwd())).toBe(0);
    const page = readFileSync(join(dir, 'attest', 'report', 'index.html'), 'utf8');
    expect(existsSync(join(dir, 'attest', 'report', 'report.css'))).toBe(true);
    expect(page).toContain(`${built.set.plans.length}`);
    expect(page).toContain('Build checks only');
    expect(io.outText()).toContain('attest/report/index.html');
    // byte-identical on a second run: nothing in the page comes from the clock
    const again = captureIo();
    await run(['report', dir], {}, again, process.cwd());
    expect(readFileSync(join(dir, 'attest', 'report', 'index.html'), 'utf8')).toBe(page);
  });

  it('a planted contrast failure in the build set is listed by step, build and rule, and counted as not passing', async () => {
    const dir = tempSite();
    const built = await buildSite(await loadSite(HOTEL));
    if (!built.ok) throw new Error('hotel must build');
    const [first, ...rest] = built.set.plans;
    if (first === undefined) throw new Error('no plans');
    const failing = { ...first, checks: { axe: { violations: 2, incomplete: 0, rulesVersion: '4.11.0' }, analytic: 'pass' as const }, audit: { rules: ['color-contrast'] } };
    writeJson(join(dir, 'attest', 'build.json'), { ...built.set, plans: [failing, ...rest] });
    expect(await run(['report', dir], {}, captureIo(), process.cwd())).toBe(0);
    const page = readFileSync(join(dir, 'attest', 'report', 'index.html'), 'utf8');
    expect(page).toContain('<td>color-contrast</td>');
    expect(page).toContain(`<th scope="row">${first.step}</th>`);
    expect(page).toContain(first.for[0] as string);
  });

  it('a floor.json that this CLI did not write is refused (exit 1), not half used', async () => {
    const dir = tempSite();
    const built = await buildSite(await loadSite(HOTEL));
    if (!built.ok) throw new Error('hotel must build');
    writeJson(join(dir, 'attest', 'build.json'), built.set);
    writeFileSync(join(dir, 'attest', 'floor.json'), '{"v":2}');
    expect(await run(['report', dir], {}, captureIo(), process.cwd())).toBe(1);
  });
});

describe('floor: axe on the original pages (Chromium)', () => {
  const clean = '<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Clean</title></head><body><main><h1>Clean</h1><p>Plain text.</p></main></body></html>';
  const bad = '<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Bad</title></head><body><main><h1>Bad</h1><p style="color:#ccc;background:#fff">Pale grey on white.</p></main></body></html>';

  it('a planted contrast failure is found and lands in the report; a clean page has none', async () => {
    const dir = tempDir();
    writeFileSync(join(dir, 'clean.html'), clean);
    writeFileSync(join(dir, 'bad.html'), bad);
    const io = captureIo();
    expect(await run(['floor', dir], {}, io, process.cwd())).toBe(0);
    const floor = JSON.parse(readFileSync(join(dir, 'attest', 'floor.json'), 'utf8')) as { pages: { page: string; violations: { rule: string }[] }[] };
    expect(floor.pages.find((p) => p.page === 'clean.html')?.violations).toEqual([]);
    expect(floor.pages.find((p) => p.page === 'bad.html')?.violations.map((v) => v.rule)).toContain('color-contrast');
    expect(readFileSync(join(dir, 'attest', 'floor.json'), 'utf8')).not.toContain('Pale grey');
    expect(io.outText()).toMatch(/scanned 2 page\(s\): 1 failing rule/);
  });

  it('a folder with no page is a setup error (1)', async () => {
    expect(await run(['floor', tempDir()], {}, captureIo(), process.cwd())).toBe(1);
  });
});

describe('the report itself is axe-clean (light, dark, forced colours; 390 and 1280 wide)', () => {
  it('0 violations on a full and a bare report', async () => {
    const dir = tempDir();
    writeFileSync(join(dir, 'full.html'), renderReport(FULL, makeTranslate()));
    writeFileSync(join(dir, 'bare.html'), renderReport(BARE, makeTranslate()));
    writeFileSync(join(dir, 'report.css'), (await import('../src/report-css')).REPORT_CSS);
    const axePath = createRequire(import.meta.url).resolve('axe-core/axe.min.js');
    const browser = await chromium.launch();
    try {
      for (const file of ['full.html', 'bare.html']) {
        for (const width of [390, 1280]) {
          for (const [colorScheme, forcedColors] of [['light', 'none'], ['dark', 'none'], ['light', 'active']] as const) {
            const context = await browser.newContext({ viewport: { width, height: 800 }, colorScheme, forcedColors });
            const page = await context.newPage();
            await page.goto(pathToFileURL(join(dir, file)).href);
            await page.addScriptTag({ path: axePath });
            const found = await page.evaluate(async (tags) => {
              const axe = (window as unknown as { axe: { run: (c: Document, o: unknown) => Promise<{ violations: { id: string }[] }> } }).axe;
              return (await axe.run(document, { runOnly: { type: 'tag', values: tags } })).violations.map((v) => v.id);
            }, [...AXE_TAGS_CI]);
            expect(found, `${file} ${width} ${colorScheme} ${forcedColors}`).toEqual([]);
            // reflow: no horizontal scroll of the page at 390 wide
            expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), `${file} ${width} reflow`).toBe(true);
            await context.close();
          }
        }
      }
    } finally {
      await browser.close();
    }
  });
});
