// NEW-12: the audit gives the same verdict from a frame built fresh for the plan and from the one frame the shell keeps and wipes.
// Every plan the hotel's build makes is audited both ways, in a real browser, with the audit page's own setup (fixture/warm-equality-page.ts).
//   default                 the seed plans (a build without the layout search), every 8th plan, first job of each, Chromium
//   SS_WARM_EQUALITY=all    the set `shapeshift audit` rebuilds from build.json (with the layout search: minutes), every job of every plan
//   SS_WARM_EQUALITY_ENGINES=chromium,firefox,webkit   which engines (default chromium); the others sample one job per plan
// Numbers go to .cache/conformance/perf.json as PF-19-<ENGINE> (counts, ids and milliseconds only, R6).
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { priceFieldsOf } from '../../core/src/compile/schema-path';
import { startServer } from '../../core/test/audit/serve.mjs';
import { AUDIT_ASSETS, HOST_VIEWPORT, PINNED_LOCALE, PINNED_TIME, PINNED_TIMEZONE, SAMPLE_CURRENCY, SITE_STYLES_FILE } from '../src/config';
import type { AuditJob, BuildOutcome } from '../src/build';
import { buildSite } from '../src/build';
import { previousSet } from '../src/build-commands';
import { checksPass } from '../../core/src/audit/checks';
import { sampleData } from '../src/sample-data';
import { coreFile, loadSite } from '../src/site-files';
import type { PageSetup } from '../src/audit-protocol';
import type { Pair } from './fixture/warm-equality-page';
import { HOTEL, REPO } from './helpers';

// A real browser, axe-core and a whole site, twice over.
vi.setConfig({ testTimeout: 7_200_000, hookTimeout: 600_000 });

const ALL = process.env['SS_WARM_EQUALITY'] === 'all';
const ENGINES = (process.env['SS_WARM_EQUALITY_ENGINES'] ?? 'chromium').split(',').map((e) => e.trim()).filter((e) => e !== '');
/** Sampling: with `all` Chromium runs every job; otherwise one job of every Nth plan (a few plans in the default, every plan in the other engines). */
const EVERY_NTH_PLAN = 8;

let dir = '';
let origin = '';
let close: () => Promise<void> = async () => undefined;
let built: Extract<BuildOutcome, { ok: true }>;
let setup: PageSetup;
let recorded: Map<string, string>;

beforeAll(async () => {
  const site = await loadSite(HOTEL);
  // The set `shapeshift audit` rebuilds from build.json (build-commands.ts auditSite): the same seed, search size and rejected layouts.
  const saved = previousSet(HOTEL);
  if (saved === undefined) throw new Error('sites/hotel/attest/build.json must be readable');
  const meta = saved.search;
  const outcome = await buildSite(site, saved, !ALL || meta === undefined ? {} : { search: { seed: meta.seed, evalsPerStep: meta.evalsPerStep, rejected: meta.rejected ?? [] } });
  if (!outcome.ok) throw new Error('hotel must build');
  built = outcome;
  // What build.json said about each plan (pass or fail), so the report can say how many plans this build still agrees with.
  recorded = new Map(saved.plans.map((p) => [p.planHash as string, checksPass(p.checks) ? 'pass' : 'fail']));

  dir = mkdtempSync(join(tmpdir(), 'ss-warm-eq-'));
  const shared = { bundle: true, minify: true, legalComments: 'none', logLevel: 'warning', write: true } as const;
  const at = (name: string): string => join(dir, name);
  await build({ ...shared, entryPoints: [fileURLToPath(new URL('./fixture/warm-equality-page.ts', import.meta.url))], platform: 'browser', format: 'iife', target: 'es2022', outfile: at(AUDIT_ASSETS.page) });
  await build({ ...shared, entryPoints: [coreFile('src/index.ts')], platform: 'browser', format: 'esm', target: 'es2022', outfile: at(AUDIT_ASSETS.engine) });
  await build({ ...shared, entryPoints: [coreFile('src/catalog/catalog.css')], outfile: at(AUDIT_ASSETS.styles) });
  copyFileSync(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), at(AUDIT_ASSETS.axe));
  const own = join(HOTEL, SITE_STYLES_FILE);
  if (existsSync(own)) copyFileSync(own, at(AUDIT_ASSETS.siteStyles));
  writeFileSync(at('index.html'), `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>ss-audit</title></head><body><script src="./${AUDIT_ASSETS.page}"></script></body></html>`);
  const server = await startServer({ base: dir, headersFile: join(HOTEL, '_headers') });
  origin = server.origin;
  close = server.close;
  setup = {
    copyFile: site.copyFile,
    effects: site.contracts.map((c) => [c.name, c.effect] as const),
    glossary: site.glossary,
    data: sampleData(site.contracts),
    priceLeaves: [...new Set(site.contracts.flatMap((c) => (c.outputSchema === undefined ? [] : priceFieldsOf(c.outputSchema))))].sort(),
    currency: SAMPLE_CURRENCY,
    stylesheets: [...(existsSync(own) ? [`${origin}/${AUDIT_ASSETS.siteStyles}`] : []), `${origin}/${AUDIT_ASSETS.styles}`],
  };
}, 900_000);

afterAll(async () => {
  await close();
  if (dir !== '') rmSync(dir, { recursive: true, force: true });
});

/** Jobs to audit in `engine`: all of them (Chromium with `all`), or the first job of each sampled plan. */
function jobsFor(engine: string): AuditJob[] {
  if (ALL && engine === 'chromium') return [...built.jobs];
  const firstOfPlan = new Map<string, AuditJob>();
  for (const j of built.jobs) if (!firstOfPlan.has(j.planHash as string)) firstOfPlan.set(j.planHash as string, j);
  const each = [...firstOfPlan.values()];
  return ALL || engine !== 'chromium' ? each : each.filter((_, i) => i % EVERY_NTH_PLAN === 0);
}

const at = (n: number[], p: number): number => [...n].sort((a, b) => a - b)[Math.min(n.length - 1, Math.max(0, Math.ceil(p * n.length) - 1))] ?? Number.NaN;
const round = (n: number): number => Math.round(n * 10) / 10;

function record(id: string, fields: Record<string, unknown>): void {
  const file = join(REPO, '.cache', 'conformance', 'perf.json');
  mkdirSync(join(REPO, '.cache', 'conformance'), { recursive: true });
  let report: { results?: Record<string, unknown> } = {};
  try {
    report = JSON.parse(readFileSync(file, 'utf8')) as typeof report;
  } catch {
    /* first result */
  }
  const result = { id, unit: 'count', measuredAt: new Date().toISOString(), ...fields };
  writeFileSync(file, `${JSON.stringify({ schema: 1, suite: 'perf', ...report, results: { ...report.results, [id]: result } }, null, 2)}\n`);
}

describe.each(ENGINES)('audit verdicts, a fresh frame against the kept one (%s)', (engine) => {
  it('are equal on every plan audited', async () => {
    const playwright = await import('@playwright/test');
    const type = { chromium: playwright.chromium, firefox: playwright.firefox, webkit: playwright.webkit }[engine];
    if (type === undefined) throw new Error(`unknown engine ${engine}`);
    const browser = await type.launch();
    const rows: { planHash: string; build: string; same: boolean; rules: string[]; fresh: Pair['fresh']; warm: Pair['warm'] }[] = [];
    try {
      const context = await browser.newContext({ viewport: { ...HOST_VIEWPORT }, locale: PINNED_LOCALE, timezoneId: PINNED_TIMEZONE, colorScheme: 'light', deviceScaleFactor: 1 });
      await context.clock.setFixedTime(new Date(PINNED_TIME));
      const page = await context.newPage();
      await page.goto(`${origin}/index.html`);
      const problem = await page.evaluate((s) => (window.ssEquality === undefined ? 'audit page script did not load' : window.ssEquality.setup(JSON.parse(s) as PageSetup)), JSON.stringify(setup));
      expect(problem).toBeNull();
      for (const job of jobsFor(engine)) {
        const text = await page.evaluate(async (j) => JSON.stringify(await window.ssEquality?.run(JSON.parse(j))), JSON.stringify({ plan: job.plan, mode: job.mode, viewport: job.viewport }));
        const pair = JSON.parse(text) as Pair;
        const strip = (v: Pair['fresh']): string => JSON.stringify({ ok: v.ok, checks: v.checks, rules: v.rules, error: v.error });
        rows.push({ planHash: job.planHash as string, build: job.build, same: strip(pair.fresh) === strip(pair.warm), rules: [...(pair.fresh.rules ?? [])], fresh: pair.fresh, warm: pair.warm });
      }
    } finally {
      await browser.close();
    }
    const different = rows.filter((r) => !r.same);
    const verdict = (r: (typeof rows)[number]): string => (r.fresh.ok && r.fresh.checks?.analytic === 'pass' && r.fresh.checks.axe.violations === 0 && r.fresh.checks.axe.incomplete === 0 ? 'pass' : 'fail');
    const planHashes = new Set(rows.map((r) => r.planHash));
    const builtHashes = new Set(built.jobs.map((j) => j.planHash as string));
    // Plans of build.json this build still makes, and what the audit now says about them (tags changed in NEW-11, so a verdict may move).
    const inFile = [...planHashes].filter((h) => recorded.has(h));
    const verdictOf = (h: string): string => verdict(rows.find((r) => r.planHash === h) as (typeof rows)[number]);
    const freshMs = rows.map((r) => r.fresh.ms);
    const warmMs = rows.map((r) => r.warm.ms);
    record(`PF-19-${engine.toUpperCase()}`, {
      title: `Audit verdicts: fresh frame against kept frame (${engine})`,
      budget: 'identical checks and rules for every plan (NEW-12)', unit: 'count', engine,
      status: different.length === 0 && rows.length > 0 ? 'pass' : 'fail',
      mode: ALL && engine === 'chromium' ? 'all jobs' : engine === 'chromium' ? `every ${EVERY_NTH_PLAN}th plan` : 'first job of every plan',
      n: rows.length, plans: planHashes.size,
      buildJsonPlans: recorded.size, buildJsonPlansThisBuildMakes: [...recorded.keys()].filter((h) => builtHashes.has(h)).length, plansBuiltNotInBuildJson: [...builtHashes].filter((h) => !recorded.has(h)).length,
      sampledInBuildJson: inFile.length, sameVerdictAsBuildJson: inFile.filter((h) => recorded.get(h) === verdictOf(h)).length,
      failedBeforePassNow: inFile.filter((h) => recorded.get(h) === 'fail' && verdictOf(h) === 'pass').length, passedBeforeFailNow: inFile.filter((h) => recorded.get(h) === 'pass' && verdictOf(h) === 'fail').length,
      verdictFailsInFresh: rows.filter((r) => verdict(r) === 'fail').length,
      different: different.length, differentJobs: different.slice(0, 10).map((r) => `${r.build} ${r.planHash.slice(0, 8)}`),
      freshMs: { p50: round(at(freshMs, 0.5)), p95: round(at(freshMs, 0.95)), total: round(freshMs.reduce((a, b) => a + b, 0)) },
      warmMs: { p50: round(at(warmMs, 0.5)), p95: round(at(warmMs, 0.95)), total: round(warmMs.reduce((a, b) => a + b, 0)), firstIncludesWarmUp: round(warmMs[0] ?? Number.NaN) },
      note: 'timings from a shared, busy machine; the first warm audit includes building the kept frame',
    });
    expect(rows.length).toBeGreaterThan(0);
    expect(different.map((r) => `${r.build} ${r.planHash.slice(0, 8)}`)).toEqual([]);
  });
});
