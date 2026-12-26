// `shapeshift audit`: the real sandbox audit for every plan of a build set, in headless Chromium.
// What runs is core's: the audit frame, the self-hosted axe-core and the analytic checks
// (audit/sandbox.ts, dom-sandbox.ts), driven by audit-page.ts exactly as the shell's surface drives
// them. The page is served under the site's real CSP (audit-server.ts: the rule for / of the site's
// _headers, so any site, not only the hotel). This file only builds the page, runs the jobs in a fixed order and merges the
// results; it never decides pass or fail: `sign` does, from the checks (core audit/checks.ts).
// Each plan is drawn with the chrome the shell adds (audit-chrome.ts: progress, Undo, Help), because it sits
// outside the plan hash and a signed record lets the browser skip its live audit (F01).
// Nothing is made up: a plan that cannot be drawn or audited keeps "not run" checks and the reason.
// Pinned for the same audit every time: clock, timezone, locale, colour scheme, viewport, order.
// ponytail: sample data (sample-data.ts) stands in for answers. Plans are audited for answers of that
// shape and size; a site that needs specific answers can ship its own samples later.
import { copyFileSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { priceFieldsOf } from '../../core/src/compile/schema-path';
import type { AuditChecks } from '../../core/src/types';
import type { PageSetup, RunJob, RunResult } from './audit-protocol';
import { NOT_RUN, describeAudit } from './build';
import type { AuditJob, BuildSet, PlanEntry } from './build';
import {
  AUDIT_ASSETS,
  HOST_VIEWPORT,
  PINNED_LOCALE,
  PINNED_TIME,
  PINNED_TIMEZONE,
  SAMPLE_CURRENCY,
  SITE_STYLES_FILE,
} from './config';
import { chromeSource } from './audit-chrome';
import { pageCsp, startServer } from './audit-server';
import { CliError } from './errors';
import { AUDIT_MSG } from './messages';
import { sampleData } from './sample-data';
import { coreFile } from './site-files';
import type { SiteInputs } from './site-files';

const HOST_PAGE = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>ss-audit</title></head><body><script src="./${AUDIT_ASSETS.page}"></script></body></html>`;

export interface AuditRunOptions {
  readonly siteDir: string;
  readonly site: SiteInputs;
  readonly set: BuildSet;
  readonly jobs: readonly AuditJob[];
  /** Draw each plan with the shell's chrome (progress, Undo, Help) and audit that (F01). Off only for a test that shows the chrome is what fails. */
  readonly chrome?: boolean;
}

/** The audit page's files in `dir`: its driver, the engine the frame runs, axe, and the stylesheets. */
async function writeAssets(dir: string, siteDir: string): Promise<{ siteStyles: boolean }> {
  const shared = { bundle: true, minify: true, legalComments: 'none', logLevel: 'warning', write: true } as const;
  const at = (name: string): string => join(dir, name);
  // The driver, built from this package's source whether we run from src/ or dist/.
  await build({ ...shared, entryPoints: [fileURLToPath(new URL('../src/audit-page.ts', import.meta.url))], platform: 'browser', format: 'iife', target: 'es2022', outfile: at(AUDIT_ASSETS.page) });
  // The engine bundle and stylesheet as tools/build-core.mjs builds them: the frame runs the real catalog.
  await build({ ...shared, entryPoints: [coreFile('src/index.ts')], platform: 'browser', format: 'esm', target: 'es2022', outfile: at(AUDIT_ASSETS.engine) });
  await build({ ...shared, entryPoints: [coreFile('src/catalog/catalog.css')], outfile: at(AUDIT_ASSETS.styles) });
  copyFileSync(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), at(AUDIT_ASSETS.axe));
  const own = join(siteDir, SITE_STYLES_FILE);
  if (existsSync(own)) copyFileSync(own, at(AUDIT_ASSETS.siteStyles));
  writeFileSync(at('index.html'), HOST_PAGE);
  return { siteStyles: existsSync(own) };
}

/** Runs of one plan, folded into the plan's checks: the worst of them, or "not run" if any could not run. */
export function fold(runs: readonly RunResult[]): { checks: AuditChecks; rules: string[]; error?: string } {
  const failed = runs.find((r): r is Extract<RunResult, { ok: false }> => !r.ok);
  if (failed) return { checks: NOT_RUN, rules: [], error: failed.error };
  const ok = runs.filter((r): r is Extract<RunResult, { ok: true }> => r.ok);
  const first = ok[0];
  if (first === undefined) return { checks: NOT_RUN, rules: [], error: 'no run' };
  const checks: AuditChecks = {
    axe: {
      violations: Math.max(...ok.map((r) => r.checks.axe.violations)),
      incomplete: Math.max(...ok.map((r) => r.checks.axe.incomplete)),
      rulesVersion: first.checks.axe.rulesVersion,
    },
    analytic: ok.every((r) => r.checks.analytic === 'pass') ? 'pass' : 'fail',
  };
  return { checks, rules: [...new Set(ok.flatMap((r) => r.rules))].sort() };
}

export async function auditInBrowser(o: AuditRunOptions): Promise<{ set: BuildSet; jobsRun: number }> {
  const dir = mkdtempSync(join(tmpdir(), 'ss-audit-'));
  try {
    const { siteStyles } = await writeAssets(dir, o.siteDir);
    const headersFile = join(o.siteDir, '_headers');
    const csp = existsSync(headersFile) ? pageCsp(readFileSync(headersFile, 'utf8')) : undefined;
    if (csp === undefined) throw new CliError(AUDIT_MSG.noHeaders('_headers'));
    const server = await startServer(dir, csp);
    // VERIFY IN PLAYWRIGHT: chromium.launch, BrowserContext.clock.setFixedTime (1.45+) and page.evaluate under the page's CSP (the sandbox suite does the last).
    const { chromium } = await import('@playwright/test');
    let browser;
    try {
      browser = await chromium.launch();
    } catch {
      await server.close();
      throw new CliError(AUDIT_MSG.noBrowser);
    }
    try {
      const context = await browser.newContext({ viewport: { ...HOST_VIEWPORT }, locale: PINNED_LOCALE, timezoneId: PINNED_TIMEZONE, colorScheme: 'light', deviceScaleFactor: 1 });
      await context.clock.setFixedTime(new Date(PINNED_TIME));
      const page = await context.newPage();
      // CSP and script errors name a directive or a URL, never a value: kept to say why the page did not start.
      const trouble: string[] = [];
      page.on('console', (m) => m.type() === 'error' && trouble.push(m.text().slice(0, 200)));
      page.on('pageerror', (e) => trouble.push(e.message.slice(0, 200)));
      await page.goto(`${server.origin}/index.html`);
      const setup: PageSetup = {
        copyFile: o.site.copyFile,
        effects: o.site.contracts.map((c) => [c.name, c.effect] as const),
        glossary: o.site.glossary,
        data: sampleData(o.site.contracts),
        priceLeaves: [...new Set(o.site.contracts.flatMap((c) => (c.outputSchema === undefined ? [] : priceFieldsOf(c.outputSchema))))].sort(),
        currency: SAMPLE_CURRENCY,
        stylesheets: [...(siteStyles ? [`${server.origin}/${AUDIT_ASSETS.siteStyles}`] : []), `${server.origin}/${AUDIT_ASSETS.styles}`],
      };
      const problem = await page.evaluate((s) => (window.ssAuditPlans === undefined ? 'audit page script did not load' : window.ssAuditPlans.setup(JSON.parse(s) as PageSetup)), JSON.stringify(setup));
      if (problem !== null) throw new CliError(AUDIT_MSG.setup([problem, ...trouble.slice(0, 3)].join(' | ')));
      const byPlan = new Map<string, RunResult[]>();
      const chromeOf = o.chrome === false ? undefined : chromeSource(o.site);
      for (const job of o.jobs) {
        // Plain JSON both ways: the plan type is deep, and Playwright's own types for it are not needed.
        const text = await page.evaluate(async (j) => JSON.stringify(await window.ssAuditPlans?.run(JSON.parse(j) as RunJob)), JSON.stringify({ plan: job.plan, mode: job.mode, viewport: job.viewport, ...(chromeOf ? { chrome: chromeOf(job) } : {}) }));
        const result: RunResult = text === undefined ? { ok: false, error: 'audit page script did not load' } : (JSON.parse(text) as RunResult);
        byPlan.set(job.planHash, [...(byPlan.get(job.planHash) ?? []), result.ok ? result : { ok: false, error: `${job.build}: ${result.error}` }]);
      }
      const plans = o.set.plans.map((p): PlanEntry => {
        const runs = byPlan.get(p.planHash);
        if (runs === undefined) return p; // not part of this call: it keeps the checks an earlier call wrote
        const folded = fold(runs);
        return { ...p, checks: folded.checks, audit: { rules: folded.rules, ...(folded.error === undefined ? {} : { error: folded.error }) } };
      });
      return { set: { ...o.set, ...describeAudit(plans), plans }, jobsRun: o.jobs.length };
    } finally {
      await browser.close();
      await server.close();
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

