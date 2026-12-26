// Shared by the local runs of the sites with the proxy functions (Node only; wrangler is a dev tool, never shipped):
//   scripts/dev-mock.mjs   one site, mock provider (default ports 8881-8883, never the e2e ports)
//   scripts/dev.mjs        hotel, taxi and steward together, mock provider (ports 8781-8783, technical-doc §8)
//   scripts/dev-mock.mjs <site> --real <provider>   one site, ONE real provider, for scripts/measure-latency.mjs
// Each site is copied into the OS temp dir with _routes.json, as a Pages build output would be (a dir under .wrangler is served
// as 404 by wrangler's asset server). Production origins in the copy become this run's ports (D-134), so no repository file is edited.
// Variables are passed as bindings: the fake values of .dev.vars.example in mock mode, so a real .dev.vars is not read for them.
// In real mode the example's keys and secrets are NOT passed, so wrangler reads packages/proxy/.dev.vars (the working directory)
// for them; this code never opens that file and never prints a value.
import { spawn } from 'node:child_process';
import { cpSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { localPairs, localizeTree } from '../../../../tools/lib/dev-origins.mjs';

const here = dirname(fileURLToPath(import.meta.url));
export const PROXY = resolve(here, '..', '..');
const ROOT = resolve(PROXY, '..', '..');

export const SITES = ['hotel', 'taxi', 'steward'];
export const E2E_BASE = 8781; // technical-doc §8 and tests/support/sites.ts: the same ports as the e2e server
export const MOCK_BASE = 8881; // E2E_BASE + 100: Playwright reuses whatever answers on 8781-8783, so a lone mock run stays off them
const INSPECTOR_OFFSET = 450; // inspector port = site port + this (8781 -> 9231, 8881 -> 9331): one per site, and `dev` and `dev:mock` never share one (two workerd on one inspector port hung a run)
export const REAL_PROVIDERS = ['nebius', 'anthropic'];
const MAX_CANNED_BYTES = 32_768; // src/providers/mock-canned.ts CANNED_MAX_BYTES

export const portsFor = (base) => Object.fromEntries(SITES.map((s, i) => [s, base + i]));

export function exampleVars() {
  const vars = {};
  for (const line of readFileSync(join(PROXY, '.dev.vars.example'), 'utf8').split(/\r?\n/)) {
    const m = /^([A-Z0-9_]+)=(.*)$/.exec(line);
    if (m && m[2]) vars[m[1]] = m[2];
  }
  return vars;
}

// mocks/ss-concierge.json as one minified line, or null (missing, not JSON, or too big: the mock then answers as it always did).
export function cannedBinding() {
  try {
    const min = JSON.stringify(JSON.parse(readFileSync(join(PROXY, 'mocks', 'ss-concierge.json'), 'utf8')));
    return min.length <= MAX_CANNED_BYTES ? min : null;
  } catch {
    return null;
  }
}

// The production chain's entry for one provider (deploy/pages/hotel.toml), as a one-alias SS_ALIAS_MAP: what is measured is
// what production runs, with no second copy of the model ids to drift.
export function realAlias(provider) {
  if (!REAL_PROVIDERS.includes(provider)) throw new Error(`--real needs one of: ${REAL_PROVIDERS.join(', ')}`);
  const raw = /^SS_ALIAS_MAP\s*=\s*'(.*)'\s*$/m.exec(readFileSync(join(ROOT, 'deploy', 'pages', 'hotel.toml'), 'utf8'))?.[1];
  const entry = raw ? JSON.parse(raw)['ss-concierge'] : null;
  if (!entry) throw new Error('deploy/pages/hotel.toml has no SS_ALIAS_MAP for ss-concierge');
  const later = Array.isArray(entry.fallback) ? entry.fallback : entry.fallback ? [entry.fallback] : [];
  const link = [{ provider: entry.provider, model: entry.model }, ...later].find((l) => l.provider === provider);
  if (!link) throw new Error(`${provider} is not in the production chain of deploy/pages/hotel.toml`);
  return JSON.stringify({ 'ss-concierge': { provider, ...(link.model ? { model: link.model } : {}), max_tokens: entry.max_tokens, temperature: entry.temperature } });
}

// Mock mode: the example's fake values, plus EMPTY values (the proxy reads "" as unset) for the two it leaves to the built-in default:
// SS_ALIAS_MAP (mock mode serves the built-in ss-concierge alias) and SS_GLOBAL_DAILY_CAP (the per-environment default applies,
// local: 100, config-and-thresholds.md §11A). Leaving them out is wrong: wrangler fills a missing variable from a real .dev.vars,
// and a stale one (an alias map naming a removed provider) turned /llm/health into 503 on every dev server (2026-12-26).
// VERIFY IN WRANGLER: a `--binding NAME=` with an empty value overrides the same name in .dev.vars (checked by `npm run dev` with a stale .dev.vars).
export function mockVars(origins) {
  const vars = { ...exampleVars(), SS_ENV: 'local', SS_MOCK_PROVIDER: 'true', SS_SITE_ORIGINS: origins, SS_ALIAS_MAP: '', SS_GLOBAL_DAILY_CAP: '' };
  const canned = cannedBinding();
  if (canned) vars.SS_MOCK_CANNED = canned;
  return vars;
}

// Starts `wrangler pages dev` for one site and returns the child process.
export function startSite({ site, ports, real = null, extra = [] }) {
  const out = join(tmpdir(), `ss-dev-site-${site}-${ports[site]}`);
  rmSync(out, { recursive: true, force: true });
  mkdirSync(out, { recursive: true });
  const src = join(ROOT, 'sites', site);
  cpSync(src, out, { recursive: true, filter: (p) => !/^[\\/](test|node_modules)([\\/]|$)/.test(p.slice(src.length)) });
  cpSync(join(PROXY, '_routes.json'), join(out, '_routes.json'));
  localizeTree(out, localPairs(ports)); // D-134

  const origins = `http://localhost:${ports[site]},http://127.0.0.1:${ports[site]}`;
  let vars;
  if (real) {
    // Only non-secret values. Per-visitor limits at the top of their ranges, because a measuring run is one visitor.
    vars = { SS_ENV: 'local', SS_MOCK_PROVIDER: 'false', SS_SITE_ORIGINS: origins, SS_ALIAS_MAP: realAlias(real), SS_PER_VISITOR_MIN: '10', SS_PER_VISITOR_DAY: '120' };
  } else {
    vars = mockVars(origins);
  }

  const wrangler = join(dirname(createRequire(import.meta.url).resolve('wrangler/package.json')), 'bin', 'wrangler.js');
  const args = [wrangler, 'pages', 'dev', out, '--port', String(ports[site]), '--ip', '127.0.0.1', '--inspector-port', String(ports[site] + INSPECTOR_OFFSET), ...extra];
  for (const [k, v] of Object.entries(vars)) args.push('--binding', `${k}=${v}`);
  return spawn(process.execPath, args, { cwd: PROXY, stdio: 'inherit' });
}
