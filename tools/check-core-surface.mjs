#!/usr/bin/env node
// S1 (security-2026-12-21b): the engine must not be able to reach a network, a worker, browser
// storage or a cookie, and must not name any AI provider host or the runtime's BYOK storage key.
// The page CSP lets a script on our origin reach seven provider hosts (D-104a); this keeps our own
// code from being that script. Comments are ignored, strings are not.
//   node tools/check-core-surface.mjs                              packages/core/src
//   node tools/check-core-surface.mjs packages/core/dist/shapeshift.js   the shipped bundle
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { collect, esc, ident, PROVIDER_HOSTS, scanFiles } from './lib/static-scan.mjs';

const RULES = [
  ...PROVIDER_HOSTS.map((host) => ({ label: host, re: new RegExp(esc(host), 'gi') })),
  { label: 'nsweb-byok', re: /nsweb[-_]byok/gi },
  ...['localStorage', 'sessionStorage'].map((name) => ({ label: name, re: ident(name) })),
  { label: 'document.cookie', re: /(?<![\w$])document\s*\.\s*cookie(?![\w$])/g },
  { label: 'fetch(', re: /(?<![\w$])fetch\s*\(/g },
  ...['XMLHttpRequest', 'WebSocket', 'EventSource', 'sendBeacon', 'importScripts'].map((name) => ({ label: name, re: ident(name) })),
  { label: 'new Worker', re: /(?<![\w$])new\s+Worker(?![\w$])/g },
  { label: 'import(', re: /(?<![\w$.])import\s*\(/g },
];

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const { files, problems } = collect(args.length > 0 ? args : [join(root, 'packages/core/src')], {
  exts: ['.ts', '.tsx', '.js', '.mjs', '.cjs', '.json', '.css', '.html'],
});
for (const p of problems) console.error(`FAIL ${p}`);
const bad = scanFiles(files, RULES, {
  okNote: 'no provider host, BYOK key, browser storage, cookie, network, worker or dynamic import',
  failNote: 'reach a provider, browser storage, the network, a worker or a dynamic import (the engine must not: D-104a, S1)',
});
process.exitCode = problems.length === 0 && bad === 0 ? 0 : 1;
