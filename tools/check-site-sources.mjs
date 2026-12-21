#!/usr/bin/env node
// S2 (security-2026-12-21b): a site's own JavaScript (js/, src/, backend/, bridge/ and the files
// beside the pages) must not name an AI provider host or the runtime's BYOK storage keys. The
// runtime (vendored, byte-pinned) and the generated engine copy are skipped: the runtime is the
// one place a key may live, and the engine copy is checked by check-core-surface.mjs.
//   node tools/check-site-sources.mjs [sites-folder]       default: SHAPESHIFT_SITES_DIR or ./sites
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { listSites, sitesDirOf } from './lib/sites.mjs';
import { collect, esc, PROVIDER_HOSTS, scanFiles } from './lib/static-scan.mjs';

const RULES = [
  ...PROVIDER_HOSTS.map((host) => ({ label: host, re: new RegExp(esc(host), 'gi') })),
  { label: 'nsweb-byok', re: /nsweb[-_]byok/gi },
];

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const sitesDir = process.argv[2] ?? sitesDirOf(root);
const sites = listSites(sitesDir);
if (sites.length === 0) {
  console.error(`FAIL ${sitesDir}: no site folder with an agent-manifest.json, wrong path?`);
  process.exit(1);
}
const { files, problems } = collect(sites.map((name) => join(sitesDir, name)), {
  exts: ['.js', '.mjs', '.cjs'],
  skip: ['runtime', 'shapeshift', 'test', 'node_modules', '.wrangler'],
});
for (const p of problems) console.error(`FAIL ${p}`);
const bad = scanFiles(files, RULES, {
  okNote: `no provider host or BYOK storage key in site code (${sites.join(', ')})`,
  failNote: 'name a provider host or a BYOK storage key; only the vendored runtime may (S2)',
});
process.exitCode = problems.length === 0 && bad === 0 ? 0 : 1;
