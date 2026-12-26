#!/usr/bin/env node
// A tiny static server for the head-pointer proof, with the headers a head page needs. No dependencies.
//   node tests/head/serve.mjs [port]      (Playwright starts it: tests/head/playwright.config.ts)
// Routes (mirroring a site: the chunk and its models sit together under /shapeshift/):
//   /shapeshift/shapeshift-head.js     tests/head/dist/shapeshift/shapeshift-head.js  (built by global-setup)
//   /shapeshift/models/...             models/head/...                                (tools/fetch-models.mjs)
//   /dist/...                          tests/head/dist/...
//   /...                               tests/head/fixture/...
//   /__tamper?on=1|0                   serve the model with its first byte changed (a hash-check negative control)
// The CSP is the hotel's page policy (read from sites/hotel/_headers), plus what a head page adds: 'wasm-unsafe-eval'
// and the Trusted Types policy name `ss-head` (added only if the hotel file does not have them yet).
import { createServer } from 'node:http';
import { readFileSync, statSync } from 'node:fs';
import { dirname, extname, join, normalize, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '../..');
const port = Number(process.argv[2] ?? 8791);
const ROUTES = [
  ['/shapeshift/models/', join(root, 'models/head')],
  ['/shapeshift/', join(here, 'dist/shapeshift')],
  ['/dist/', join(here, 'dist')],
  ['/', join(here, 'fixture')],
];
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.wasm': 'application/wasm', '.css': 'text/css' };
// The hotel's own page policy (the `/` block of sites/hotel/_headers: its connect-src lists the key providers and no
// *.googleapis.com wildcard), with the two things a head page adds. Read, not copied, so this proof follows the site.
const pageCsp = () => {
  const block = readFileSync(join(root, 'sites/hotel/_headers'), 'utf8').split(/\r?\n/);
  const at = block.findIndex((l) => l === '/');
  const line = block.slice(at + 1).find((l) => /^\s+Content-Security-Policy:/.test(l));
  if (at < 0 || line === undefined) throw new Error('sites/hotel/_headers has no CSP under `/`');
  return line
    .replace(/^\s+Content-Security-Policy:\s*/, '')
    .replace(/(script-src [^;]*)/, (m) => (m.includes("'wasm-unsafe-eval'") ? m : `${m} 'wasm-unsafe-eval'`))
    .replace(/(trusted-types [^;]*)$/, (m) => (m.split(' ').includes('ss-head') ? m : `${m} ss-head`));
};
const CSP = pageCsp();
let tamper = false;

createServer((req, res) => {
  const url = new URL(req.url ?? '/', 'http://x');
  if (url.pathname === '/__tamper') {
    tamper = url.searchParams.get('on') === '1';
    res.end(String(tamper));
    return;
  }
  const route = ROUTES.find(([prefix]) => url.pathname.startsWith(prefix));
  const rel = decodeURIComponent(url.pathname.slice(route?.[0].length ?? 0)) || 'index.html';
  const file = route === undefined ? '' : normalize(join(route[1], rel));
  try {
    if (route === undefined || !file.startsWith(route[1] + sep) || !statSync(file).isFile()) throw new Error('not found');
    const body = readFileSync(file);
    if (tamper && file.endsWith('.task')) body[0] = (body[0] ?? 0) ^ 0xff;
    res.writeHead(200, {
      'content-type': TYPES[extname(file)] ?? 'application/octet-stream',
      'content-security-policy': CSP,
      'permissions-policy': 'camera=(self)',
      'cache-control': 'no-store',
    });
    res.end(body);
  } catch {
    res.writeHead(404, { 'content-type': 'text/plain' });
    res.end('not found');
  }
}).listen(port, '127.0.0.1', () => console.log(`head proof server on http://127.0.0.1:${port}`));
