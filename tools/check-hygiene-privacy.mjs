#!/usr/bin/env node
// Privacy and security hygiene guards (docs/privacy.md 10O metrics, docs/security.md section 6; gaps T-464, T-545):
//   H5  0 third-party scripts on our pages: no <script src>, stylesheet, preload, preconnect, @import or url() to
//       another origin in a site page or in the engine's CSS (a link to another site is fine; a load is not)
//   H6  no Math.random in shipped code: IDs come from crypto.randomUUID (security.md section 6 rule 6). Our own
//       sites only (a folder under sites/ with an agent-manifest.json); vendored upstream examples are not ours
//   H7  0 server stores of visitor data: no KV, D1, R2, queue, Hyperdrive, Vectorize or Analytics Engine binding in
//       a wrangler file. The proxy keeps only Durable Object counters (privacy.md 10O)
//   H8  no HTML-from-string sink in the engine: innerHTML, outerHTML, insertAdjacentHTML, document.write (security.md
//       section 6 rule 1, T-465). The engine builds elements and sets textContent; text comes from copy keys
//   H9  no environment read in the engine: process.env, import.meta.env (security.md section 6, T-586). The engine runs
//       in a browser; a key or switch comes in through its options or a build-time define, never from the environment
//   H11 the state-storage table (architecture.md 4, privacy.md 10O) in code: the engine holds flow state, data, vault and plan cache in memory and
//       reaches the tab's sessionStorage only through a store the site hands in; the one store it opens itself is IndexedDB, in profile/store.ts.
//       No Cache API, no openDatabase, no cookie store, no StorageManager anywhere, and no indexedDB in any other file (T-575;
//       localStorage, sessionStorage and document.cookie are already S1, tools/check-core-surface.mjs)
// A hit prints the file, line and rule only (R13).
//   node tools/check-hygiene-privacy.mjs [--root <repo folder>]       default: the repository this file is in
import { existsSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { listSites } from './lib/sites.mjs';
import { collect, ident, scanFiles } from './lib/static-scan.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const rootArg = process.argv.indexOf('--root');
const root = resolve(rootArg === -1 ? join(here, '..') : (process.argv[rootArg + 1] ?? '.'));
const SKIP = ['runtime', 'shapeshift', 'test', 'node_modules', '.wrangler'];
const EXTERNAL = String.raw`["']?(?:https?:)?//`;

// H5. A <link> that loads something (not canonical, alternate, icon, me ...) and a CSS fetch to another origin.
export const THIRD_PARTY = [
  { label: 'script src to another origin', re: new RegExp(String.raw`<script\b[^>]*\bsrc\s*=\s*${EXTERNAL}`, 'gi') },
  {
    label: 'stylesheet, preload or preconnect to another origin',
    re: new RegExp(String.raw`<link\b(?=[^>]*\brel\s*=\s*["']?(?:stylesheet|preload|prefetch|preconnect|dns-prefetch|modulepreload))[^>]*\bhref\s*=\s*${EXTERNAL}`, 'gi'),
  },
  { label: '@import of another origin', re: new RegExp(String.raw`@import\s+(?:url\(\s*)?${EXTERNAL}`, 'gi') },
  { label: 'url() to another origin', re: new RegExp(String.raw`url\(\s*${EXTERNAL}`, 'gi') },
];

// H6. `Math.random()` and `Math["random"]` with any spacing.
const WEAK_RANDOM = [{ label: 'Math.random (use crypto.randomUUID)', re: /(?<![\w$])Math\s*(?:\.\s*random|\[\s*["']random["']\s*\])\s*\(/g }];

// H8. The names as whole words (so `el['innerHTML']` and `{ innerHTML }` are caught too), and document.write(ln).
const HTML_SINKS = [
  { label: 'HTML-from-string sink', re: /(?<![\w$])(?:innerHTML|outerHTML|insertAdjacentHTML)(?![\w$])/g },
  { label: 'document.write', re: /(?<![\w$])document\s*(?:\.\s*|\[\s*["'])write(?:ln)?(?![\w$])/g },
];

// H9. `process.env`, `process["env"]` and `import.meta.env`, with any spacing.
const ENV_READS = [
  { label: 'environment read', re: /(?<![\w$])process\s*(?:\.\s*env|\[\s*["']env["']\s*\])(?![\w$])/g },
  { label: 'environment read', re: /(?<![\w$])import\s*\.\s*meta\s*\.\s*env(?![\w$])/g },
];

// H11. Storage the table does not list. `caches.open(...)` and the like, not a variable that happens to be called caches.
const OTHER_STORAGE = [
  { label: 'Cache API', re: /(?<![\w$.])caches\s*\.\s*(?:open|match|keys|delete|has)\b/g },
  ...['CacheStorage', 'openDatabase', 'cookieStore', 'StorageManager'].map((name) => ({ label: name, re: ident(name) })),
  { label: 'navigator.storage', re: /(?<![\w$])navigator\s*\.\s*storage(?![\w$])/g },
];
const INDEXEDDB = [{ label: 'indexedDB outside the profile store', re: ident('indexedDB') }];
const PROFILE_STORE = join('packages', 'core', 'src', 'profile', 'store.ts');

// H7. A table header `[[kv_namespaces]]` (any env prefix) or a key `kv_namespaces = [...]`.
const STORES = 'kv_namespaces|d1_databases|r2_buckets|queues|hyperdrive|vectorize|analytics_engine_datasets';
export const STORE_RULES = [
  { label: 'storage binding', re: new RegExp(String.raw`^[ \t]*\[{1,2}(?:[\w-]+\.)*(?:${STORES})(?:\.[\w-]+)*\]{1,2}`, 'gm') },
  { label: 'storage binding', re: new RegExp(String.raw`^[ \t]*(?:${STORES})[ \t]*=`, 'gm') },
];
export const blankComments = (text) => text.replace(/#[^\n]*/g, (m) => ' '.repeat(m.length));

/** The sites of this tree (a folder with an agent-manifest.json), as paths. */
const oursIn = (dir) => (existsSync(join(dir, 'sites')) ? listSites(join(dir, 'sites')).map((n) => join(dir, 'sites', n)) : []);

/** H5's files: the pages and stylesheets of our sites and the engine's CSS. Exported for tools/check-privacy-metrics.mjs. */
export function pageFiles(dir) {
  const engine = join(dir, 'packages/core/src');
  return collect([...oursIn(dir), ...(existsSync(engine) ? [engine] : [])], { exts: ['.html', '.css'], skip: SKIP });
}

/** H7's files: every wrangler file of the proxy and of the Pages config. Exported for tools/check-privacy-metrics.mjs. */
export function wranglerFiles(dir) {
  const tomlsIn = (sub, keep) => (existsSync(join(dir, sub)) ? readdirSync(join(dir, sub)).filter(keep).map((f) => join(dir, sub, f)) : []);
  return [...tomlsIn('packages/proxy', (f) => /^wrangler.*\.toml$/.test(f)), ...tomlsIn('deploy/pages', (f) => f.endsWith('.toml'))];
}

function main() {
  let failed = 0;
  const ours = oursIn(root);

  const pages = pageFiles(root);
  failed += scanFiles(pages.files, THIRD_PARTY, {
    prepare: (text) => text,
    okNote: '0 third-party scripts, stylesheets or fonts on our pages (H5)',
    failNote: 'load something from another origin (privacy.md 10O: 0 third-party scripts)',
    detail: () => '',
  });

  const code = collect([...ours, join(root, 'packages/core/src'), ...['src', 'functions'].map((d) => join(root, 'packages/proxy', d))], {
    exts: ['.ts', '.js', '.mjs', '.cjs'],
    skip: SKIP,
  });
  for (const p of code.problems.filter((p) => !/no source files/.test(p))) {
    console.error(`FAIL ${p}`);
    failed += 1;
  }
  failed += scanFiles(code.files, WEAK_RANDOM, {
    okNote: 'no Math.random in shipped code (H6)',
    failNote: 'use Math.random where an ID or token may be made (security.md section 6 rule 6: crypto.randomUUID)',
    detail: () => '',
  });

  const core = collect([join(root, 'packages/core/src')], { exts: ['.ts', '.js', '.mjs', '.cjs'], skip: SKIP });
  failed += scanFiles(core.files, HTML_SINKS, {
    okNote: 'no innerHTML, outerHTML, insertAdjacentHTML or document.write in the engine (H8)',
    failNote: 'build markup from a string (security.md section 6 rule 1: createElement and textContent only)',
    detail: () => '',
  });

  failed += scanFiles(core.files, ENV_READS, {
    okNote: 'no process.env or import.meta.env in the engine (H9)',
    failNote: 'read the environment (security.md section 6: keys and switches come in as options or build-time defines)',
    detail: () => '',
  });

  failed += scanFiles(core.files, OTHER_STORAGE, {
    okNote: 'no Cache API, openDatabase, cookie store or StorageManager in the engine (H11)',
    failNote: 'use a storage the state table does not list (privacy.md 10O)',
    detail: () => '',
  });
  failed += scanFiles(core.files.filter((file) => !file.endsWith(PROFILE_STORE)), INDEXEDDB, {
    okNote: 'indexedDB only in profile/store.ts (H11)',
    failNote: 'open IndexedDB outside the profile store (architecture.md 4: only the profile is persistent)',
    detail: () => '',
  });

  const tomls = wranglerFiles(root);
  if (tomls.length === 0) {
    console.error('FAIL no wrangler file found under packages/proxy or deploy/pages, so the store check read nothing');
    failed += 1;
  }
  failed += scanFiles(tomls, STORE_RULES, {
    prepare: blankComments,
    okNote: '0 server-side stores of visitor data in the wrangler files (H7)',
    failNote: 'bind a data store (privacy.md 10O: only Durable Object counters, no KV, D1, R2 or queue)',
    detail: () => '',
  });
  return failed === 0 ? 0 : 1;
}

// Run as a script, not when tools/check-privacy-metrics.mjs imports the rules.
if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) process.exitCode = main();
