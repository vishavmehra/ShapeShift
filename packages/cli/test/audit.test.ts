import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { verifyAuditRecord } from '../../core/src/audit/attest';
import { auditGate } from '../../core/src/audit/gate';
import { catalogHashOf as browserCatalogHash, loadRecordStore } from '../../core/src/audit/record-store';
import { checksPass } from '../../core/src/audit/checks';
import type { AuditRecord, ScreenPlan } from '../../core/src/types';
import { fold, auditInBrowser } from '../src/audit-browser';
import type { RunResult } from '../src/audit-protocol';
import { NOT_RUN, buildSite, describeAudit } from '../src/build';
import type { AuditJob, BuildOutcome, BuildSet } from '../src/build';
import { run } from '../src/cli';
import { jsonText, writeJson } from '../src/files';
import { signerFromSeed } from '../src/keys';
import { readBuildSet } from '../src/read-build';
import { sampleData, sampleOf } from '../src/sample-data';
import { signSet } from '../src/sign';
import { loadSite } from '../src/site-files';
import type { SiteInputs } from '../src/site-files';
import { HOTEL, TS, captureIo, cleanTempSites, ephemeralSeed, tempSite } from './helpers';

// A real Chromium, axe-core and a whole site: far more than 5 s.
vi.setConfig({ testTimeout: 240_000, hookTimeout: 240_000 });

let site: SiteInputs;
let built: Extract<BuildOutcome, { ok: true }>;
beforeAll(async () => {
  site = await loadSite(HOTEL);
  const outcome = await buildSite(site);
  if (!outcome.ok) throw new Error('hotel must build');
  built = outcome;
});
afterAll(cleanTempSites);

/** A few plans that between them cover a form, a hold variant, a split review and a result. */
function subset(): { set: BuildSet; jobs: AuditJob[] } {
  const wanted = (j: AuditJob): boolean =>
    j.viewport.width === 390 &&
    ((j.plan.step === 'dates' && j.mode === 'lean') ||
      (j.plan.step === 'guest_details' && j.build.includes('+hold(hold_room)') && j.mode === 'one-step') ||
      (j.plan.step === 'review' && j.mode === 'one-step' && !j.build.includes('hold')) ||
      (j.plan.step === 'result' && j.mode === 'large-simple'));
  const jobs = built.jobs.filter(wanted);
  const hashes = new Set(jobs.map((j) => j.planHash));
  return { set: { ...built.set, plans: built.set.plans.filter((p) => hashes.has(p.planHash)) }, jobs };
}

describe('browser audit of a few real plans', () => {
  it('runs the real sandbox: axe version recorded, nothing failed, and the records sign as pass', async () => {
    const { set, jobs } = subset();
    expect(jobs.length).toBeGreaterThanOrEqual(4);
    const out = await auditInBrowser({ siteDir: HOTEL, site, set, jobs });
    expect(out.set.audit).toBe('browser-sandbox');
    expect(out.set.browserOnly).toEqual([]);
    for (const p of out.set.plans) {
      expect(p.audit, p.step).toEqual({ rules: [] });
      expect(p.checks.axe.rulesVersion).toMatch(/^4\.\d+\.\d+/); // axe really ran: not "not-run"
      expect(p.checks).toMatchObject({ axe: { violations: 0, incomplete: 0 }, analytic: 'pass' });
    }
    const signer = signerFromSeed(ephemeralSeed());
    const { records, keys } = await signSet(out.set, signer, TS as never);
    expect(records.audit).toBe('browser-sandbox');
    for (const r of records.records as AuditRecord[]) {
      expect(r.result).toBe('pass');
      expect(await verifyAuditRecord(r, keys.keys)).toBe('valid');
    }
  });

  it('is deterministic: the same plans audited twice give the same file', async () => {
    const { set, jobs } = subset();
    const a = await auditInBrowser({ siteDir: HOTEL, site, set, jobs });
    const b = await auditInBrowser({ siteDir: HOTEL, site, set, jobs });
    expect(jsonText(a.set)).toBe(jsonText(b.set));
  });

  it('a plan the browser cannot draw is "not run" with the reason, and signs as fail', async () => {
    const { set, jobs } = subset();
    const first = jobs[0];
    if (first === undefined) throw new Error('no jobs');
    const broken: ScreenPlan = { ...first.plan, nodes: [...first.plan.nodes, { c: 'ss-text-block', text: 'no.such.key' as never }] };
    const out = await auditInBrowser({
      siteDir: HOTEL,
      site,
      set: { ...set, plans: set.plans.filter((p) => p.planHash === first.planHash) },
      jobs: jobs.filter((j) => j.planHash === first.planHash).map((j) => ({ ...j, plan: broken })),
    });
    const entry = out.set.plans[0];
    expect(entry?.checks).toEqual(NOT_RUN);
    expect(entry?.audit?.error).toMatch(/^.*render: /);
    expect(checksPass(entry?.checks ?? NOT_RUN)).toBe(false);
    const { records } = await signSet(out.set, signerFromSeed(ephemeralSeed()), TS as never);
    expect(records.records.map((r) => r.result)).toEqual(['fail']);
  });
});

describe('fold: one plan, several runs', () => {
  const clean = (v: number, i: number, analytic: 'pass' | 'fail' = 'pass'): RunResult => ({ ok: true, checks: { axe: { violations: v, incomplete: i, rulesVersion: '4.14.1' }, analytic }, rules: v > 0 ? ['color-contrast'] : [] });
  it('takes the worst of the runs', () => {
    expect(fold([clean(0, 0), clean(2, 1, 'fail')])).toEqual({ checks: { axe: { violations: 2, incomplete: 1, rulesVersion: '4.14.1' }, analytic: 'fail' }, rules: ['color-contrast'] });
    expect(checksPass(fold([clean(0, 0), clean(0, 0)]).checks)).toBe(true);
  });
  it('a run that could not happen makes the whole plan "not run"', () => {
    const out = fold([clean(0, 0), { ok: false, error: 'lean@390x844: render: x' }]);
    expect(out.checks).toEqual(NOT_RUN);
    expect(out.error).toContain('render');
    expect(fold([]).checks).toEqual(NOT_RUN);
  });
});

describe('describeAudit and build.json', () => {
  it('browser-sandbox only when every plan was audited', () => {
    const [a, b] = built.set.plans;
    if (a === undefined || b === undefined) throw new Error('need two plans');
    expect(describeAudit([a, b]).audit).toBe('build-static');
    expect(describeAudit([{ ...a, audit: { rules: [] } }, b]).audit).toBe('build-static');
    expect(describeAudit([{ ...a, audit: { rules: [] } }, { ...b, audit: { rules: [] } }]).audit).toBe('browser-sandbox');
  });

  it('build keeps the checks of an unchanged plan of the same catalog and resets nothing else', async () => {
    const [a] = built.set.plans;
    if (a === undefined) throw new Error('need a plan');
    const audited = { ...a, checks: { axe: { violations: 0, incomplete: 0, rulesVersion: '4.14.1' }, analytic: 'pass' as const }, audit: { rules: [] as string[] } };
    const again = await buildSite(site, { ...built.set, plans: [audited] });
    if (!again.ok) throw new Error('build failed');
    expect(again.set.plans[0]).toEqual(audited);
    expect(again.set.plans.slice(1).every((p) => p.audit === undefined && p.checks === NOT_RUN)).toBe(true);
    const other = await buildSite(site, { ...built.set, catalogHash: '0'.repeat(64) as never, plans: [audited] });
    if (!other.ok) throw new Error('build failed');
    expect(other.set.plans[0]?.audit).toBeUndefined(); // another catalog: the old verdict does not carry over
  });

  it('a build.json with a bad audit field is refused', () => {
    const dir = tempSite();
    const dirSet = { ...built.set, plans: [{ ...built.set.plans[0], audit: { rules: 'nope' } }] };
    const file = join(dir, 'attest', 'build.json');
    writeJson(file, dirSet);
    expect(() => readBuildSet(file, 'attest/build.json')).toThrow(/not a build set/);
  });
});

describe('sample data', () => {
  it('is deterministic and shaped by the schema', () => {
    const schema = { type: 'object', properties: { n: { type: 'integer', minimum: 0 }, p: { type: 'integer', 'x-ss-kind': 'price' }, s: { type: ['string', 'null'] }, e: { enum: ['a', 'b'] }, d: { type: 'string', format: 'date' }, expiresAt: { type: 'string' }, l: { type: 'array', items: { type: 'string' } }, b: { type: ['boolean', 'null'] }, c: { const: 7 } } };
    const a = sampleOf(schema);
    expect(a).toEqual(sampleOf(schema));
    expect(a).toMatchObject({ n: 1, p: 4500, s: 'Sample s', e: 'a', d: '2027-02-01', expiresAt: '2027-02-01T10:00:00Z', b: true, c: 7 });
    expect((a as { l: string[] }).l).toHaveLength(4);
  });
  it('covers every hotel action with an output schema', () => {
    const data = sampleData(site.contracts);
    for (const c of site.contracts) expect(Object.hasOwn(data, c.name)).toBe(c.outputSchema !== undefined);
  });
});

describe('the audit command', () => {
  it('without a build.json it says to build first (exit 1)', async () => {
    const io = captureIo();
    expect(await run(['audit', tempSite()], {}, io, process.cwd())).toBe(1);
    expect(io.errText()).toContain('run "shapeshift build" first');
  });

  it('a build.json that no longer matches the site is stale (exit 1)', async () => {
    const dir = tempSite();
    const set = { ...built.set, plans: built.set.plans.slice(1) };
    writeJson(join(dir, 'attest', 'build.json'), set);
    const io = captureIo();
    expect(await run(['audit', dir], {}, io, process.cwd())).toBe(1);
    expect(io.errText()).toContain('is stale');
  });

  it('end to end through files: build, audit, sign; every record passes and verifies', async () => {
    const dir = tempSite();
    const env = { SS_SIGNING_KEY: ephemeralSeed(), SOURCE_DATE_EPOCH: '1799057520' };
    expect(await run(['build', dir, '--no-search'], {}, captureIo(), process.cwd())).toBe(0);
    const io = captureIo();
    expect(await run(['audit', dir], {}, io, process.cwd())).toBe(0);
    expect(io.outText()).toMatch(/audited \d+ plan\(s\) in \d+ run\(s\): \d+ pass, 0 fail/);
    expect(await run(['build', dir, '--no-search'], {}, captureIo(), process.cwd())).toBe(0); // idempotent: keeps the audit
    const set = readBuildSet(join(dir, 'attest', 'build.json'), 'build.json');
    expect(set.audit).toBe('browser-sandbox');
    expect(await run(['sign', dir], env, captureIo(), process.cwd())).toBe(0);
    const file = JSON.parse(readFileSync(join(dir, 'attest', 'records.json'), 'utf8')) as { audit: string; records: AuditRecord[] };
    const keys = (JSON.parse(readFileSync(join(dir, 'attest', 'public-key.json'), 'utf8')) as { keys: Record<string, never> }).keys;
    expect(file.audit).toBe('browser-sandbox');
    expect(file.records).toHaveLength(set.plans.length);
    // The browser side: core's record store reads the files, hashes the catalog its own way, and the I5 gate
    // accepts a plan from its signed record without a live audit.
    const store = await loadRecordStore({ readJson: async (name) => JSON.parse(readFileSync(join(dir, 'attest', name), 'utf8')) as unknown, catalogSchema: site.catalogSchema });
    expect(store?.catalogHash).toBe(set.catalogHash);
    expect(await browserCatalogHash(site.catalogSchema)).toBe(set.catalogHash);
    const some = set.plans[0]?.planHash;
    const record = some === undefined ? undefined : store?.recordFor(some);
    if (store === null || some === undefined || record === undefined) throw new Error('store must hold the first plan');
    const gate = await auditGate({ planHash: some, catalogHash: store.catalogHash, record }, { keys: store.keys, liveAudit: async () => { throw new Error('no live audit expected'); } });
    expect(gate).toEqual({ ok: true, via: 'signature', errors: [] });
    for (const r of file.records) {
      expect(r.result).toBe('pass');
      expect(await verifyAuditRecord(r, keys)).toBe('valid');
    }
  });
});
