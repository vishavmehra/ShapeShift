import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { checksPass } from '../../core/src/audit/checks';
import { auditInBrowser } from '../src/audit-browser';
import { pageCsp, startServer } from '../src/audit-server';
import { buildSite } from '../src/build';
import type { AuditJob } from '../src/build';
import { loadSite } from '../src/site-files';
import { HOTEL, TAXI, cleanTempSites, tempDir } from './helpers';

// The audit page is served under the site's own page policy, whichever site it is (NEW-21: the taxi, not only the hotel).
vi.setConfig({ testTimeout: 240_000, hookTimeout: 240_000 });
afterAll(cleanTempSites);

const csp = 'default-src \'self\'; require-trusted-types-for \'script\'; trusted-types agentify-website';

describe('the page policy of a _headers file', () => {
  it('is the rule for / and gets the audit\'s own Trusted Types policy added once; both real sites have one', () => {
    for (const site of [HOTEL, TAXI]) {
      const found = pageCsp(readFileSync(join(site, '_headers'), 'utf8'));
      expect(found, site).toBeDefined();
      expect(found?.split(/\s+/).filter((w) => w === 'ss-audit-axe')).toHaveLength(1);
      expect(found).toContain("script-src 'self'");
    }
    const text = `/\n  Content-Security-Policy: ${csp}\n\n/bridge/*\n  Content-Security-Policy: default-src 'none'\n`;
    expect(pageCsp(text)).toBe(`${csp} ss-audit-axe`);
  });

  it('needs no hotel page: a site with only /quote* and a trusted-types policy works; a file without a page policy gives none', () => {
    expect(pageCsp(`/quote*\n  Content-Security-Policy: ${csp}\n`)).toBe(`${csp} ss-audit-axe`);
    expect(pageCsp(`/bridge/*\n  Content-Security-Policy: ${csp}\n`)).toBeUndefined(); // an asset rule is not the page's
    expect(pageCsp('/*\n  X-Frame-Options: DENY\n')).toBeUndefined();
    expect(pageCsp('')).toBeUndefined();
  });
});

describe('the audit server', () => {
  it('serves files of its folder with the policy header, and nothing outside it', async () => {
    const dir = tempDir();
    mkdirSync(join(dir, 'sub'));
    writeFileSync(join(dir, 'index.html'), '<p>ok</p>');
    const server = await startServer(join(dir, 'sub'), csp);
    try {
      writeFileSync(join(dir, 'sub', 'a.js'), '1');
      const a = await fetch(`${server.origin}/a.js`);
      expect(a.status).toBe(200);
      expect(a.headers.get('content-security-policy')).toBe(csp);
      expect(a.headers.get('content-type')).toContain('javascript');
      expect((await fetch(`${server.origin}/missing.js`)).status).toBe(404);
      expect((await fetch(`${server.origin}/..%2Findex.html`)).status).toBe(404); // out of the folder
    } finally {
      await server.close();
    }
  });
});

describe('the taxi, audited in the browser', () => {
  it('draws one plan per mode with its chrome under the taxi\'s own policy, and axe really runs', async () => {
    const site = await loadSite(TAXI);
    const outcome = await buildSite(site);
    if (!outcome.ok) throw new Error('the taxi must build');
    const jobs: AuditJob[] = (['lean', 'large-simple', 'one-step'] as const).flatMap((mode) => {
      const job = outcome.jobs.find((j) => j.mode === mode && j.viewport.width === 390);
      return job === undefined ? [] : [job];
    });
    expect(jobs.length).toBe(3);
    const hashes = new Set(jobs.map((j) => j.planHash));
    const set = { ...outcome.set, plans: outcome.set.plans.filter((p) => hashes.has(p.planHash)) };
    const out = await auditInBrowser({ siteDir: TAXI, site, set, jobs });
    expect(out.set.audit).toBe('browser-sandbox');
    for (const p of out.set.plans) {
      expect(p.audit?.error, p.step).toBeUndefined();
      expect(p.checks.axe.rulesVersion).toMatch(/^4\.\d+\.\d+/);
      expect(checksPass(p.checks), `${p.step} ${p.audit?.rules.join(',')}`).toBe(true);
    }
  });
});
