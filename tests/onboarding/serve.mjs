#!/usr/bin/env node
// A tiny static server for the control-surface proof. No dependencies.
//   node tests/onboarding/serve.mjs [port]      (Playwright starts it: tests/onboarding/playwright.config.ts)
//   /catalog/...   packages/core/src/catalog/...   the catalog's CSS (catalog.css imports the rest by relative path)
//   /dist/...      tests/onboarding/dist/...       the bundle global-setup built
//   /...           tests/onboarding/fixture/...
// Every response carries the hotel's own page CSP (the `/` block of sites/hotel/_headers), read at start-up so this
// proof follows the site: no inline script, no eval, Trusted Types required.
import { createServer } from 'node:http';
import { readFileSync, statSync } from 'node:fs';
import { dirname, extname, join, normalize, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '../..');
const port = Number(process.argv[2] ?? 8793);
const ROUTES = [
  ['/catalog/', join(root, 'packages/core/src/catalog')],
  ['/dist/', join(here, 'dist')],
  ['/', join(here, 'fixture')],
];
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8' };
const pageCsp = () => {
  const lines = readFileSync(join(root, 'sites/hotel/_headers'), 'utf8').split(/\r?\n/);
  const at = lines.findIndex((l) => l === '/');
  const line = lines.slice(at + 1).find((l) => /^\s+Content-Security-Policy:/.test(l));
  if (at < 0 || line === undefined) throw new Error('sites/hotel/_headers has no CSP under `/`');
  return line.replace(/^\s+Content-Security-Policy:\s*/, '');
};
const CSP = pageCsp();

createServer((req, res) => {
  const url = new URL(req.url ?? '/', 'http://x');
  const route = ROUTES.find(([prefix]) => url.pathname.startsWith(prefix));
  const rel = decodeURIComponent(url.pathname.slice(route?.[0].length ?? 0)) || 'index.html';
  const file = route === undefined ? '' : normalize(join(route[1], rel));
  try {
    if (route === undefined || !file.startsWith(route[1] + sep) || !statSync(file).isFile()) throw new Error('not found');
    res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream', 'content-security-policy': CSP, 'cache-control': 'no-store' });
    res.end(readFileSync(file));
  } catch {
    res.writeHead(404, { 'content-type': 'text/plain' });
    res.end('not found');
  }
}).listen(port, '127.0.0.1', () => console.log(`control-surface proof server on http://127.0.0.1:${port}`));
