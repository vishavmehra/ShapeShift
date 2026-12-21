// `npm run dev:mock -w @shapeshift/proxy [site] [extra wrangler args]`: serves one site (default hotel, port 8881) with
// the proxy functions in MOCK mode. No provider key, no Durable Object: the in-memory limiter is used (SS_ENV=local).
// The site is copied into a temp dir with _routes.json, as a Pages build output would be (a dir under .wrangler is
// served as 404 by wrangler's asset server, so the copy lives in the OS temp dir).
// Variables come from .dev.vars.example (fake values) and are passed as bindings, so a real .dev.vars is not read for
// them. For the real Durable Object locally, see wrangler.limiter.toml. Node only; wrangler is a dev tool, never shipped.
import { spawn } from 'node:child_process';
import { cpSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

// The e2e suite's ports (tests/support/sites.ts) plus 100: Playwright reuses whatever answers on 8781-8783, so this
// server must never sit there.
const PORTS = { hotel: 8881, taxi: 8882, steward: 8883 };
const here = dirname(fileURLToPath(import.meta.url));
const proxy = resolve(here, '..');
const site = process.argv[2] ?? 'hotel';
if (!(site in PORTS)) {
  console.error(`usage: dev-mock.mjs [${Object.keys(PORTS).join('|')}]`);
  process.exit(2);
}

const out = join(tmpdir(), `ss-dev-site-${site}`);
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
const src = resolve(proxy, '..', '..', 'sites', site);
cpSync(src, out, { recursive: true, filter: (p) => !/^[\\/](test|node_modules)([\\/]|$)/.test(p.slice(src.length)) });
cpSync(join(proxy, '_routes.json'), join(out, '_routes.json'));

const vars = {};
for (const line of readFileSync(join(proxy, '.dev.vars.example'), 'utf8').split(/\r?\n/)) {
  const m = /^([A-Z0-9_]+)=(.*)$/.exec(line);
  if (m && m[2]) vars[m[1]] = m[2];
}
Object.assign(vars, { SS_ENV: 'local', SS_MOCK_PROVIDER: 'true', SS_SITE_ORIGINS: `http://localhost:${PORTS[site]},http://127.0.0.1:${PORTS[site]}` });
delete vars['SS_ALIAS_MAP']; // mock mode serves the built-in ss-concierge alias

const wrangler = join(dirname(createRequire(import.meta.url).resolve('wrangler/package.json')), 'bin', 'wrangler.js');
const args = [wrangler, 'pages', 'dev', out, '--port', String(PORTS[site]), '--ip', '127.0.0.1', ...process.argv.slice(3)];
for (const [k, v] of Object.entries(vars)) args.push('--binding', `${k}=${v}`);
console.log(`proxy mock mode: http://localhost:${PORTS[site]}/  (health: /llm/health)`);
spawn(process.execPath, args, { cwd: proxy, stdio: 'inherit' }).on('exit', (c) => process.exit(c ?? 1));
