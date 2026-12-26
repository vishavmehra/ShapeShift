#!/usr/bin/env node
// A tiny static server for the voice proof, with the hotel's own headers. No dependencies.
//   node tests/voice/serve.mjs [port]      (Playwright starts it: tests/voice/playwright.config.ts)
// Routes (mirroring a site: the chunk, its worker and its models sit together under /shapeshift/):
//   /shapeshift/models/...        models/voice/...                  (tools/fetch-models.mjs)
//   /shapeshift/...               tests/voice/dist/shapeshift/...   (built by global-setup)
//   /dist/...                     tests/voice/dist/...
//   /...                          tests/voice/fixture/...
//   /__tamper?file=<part>         serve that file with one byte changed (a hash-check negative control); part is a path
//                                 prefix under /shapeshift/models/, or `off` to stop; the first byte of a .wasm is changed
//                                 after the 8 byte header so only the hash can catch it
// The CSP is the hotel's page policy EXACTLY as sites/hotel/_headers has it (the `/` rule), with nothing added: this proves
// that policy is enough for voice and the head pointer. It is sent with every file, the worker's script included: the
// strictest case (on Cloudflare no rule matches /shapeshift/*, so the worker has no policy of its own).
import { createServer } from 'node:http';
import { readFileSync, statSync } from 'node:fs';
import { dirname, extname, join, normalize, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '../..');
const port = Number(process.argv[2] ?? 8792);
const ROUTES = [
  ['/shapeshift/models/', join(root, 'models/voice')],
  ['/shapeshift/', join(here, 'dist/shapeshift')],
  ['/dist/', join(here, 'dist')],
  ['/', join(here, 'fixture')],
];
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.wasm': 'application/wasm', '.css': 'text/css' };
const pageCsp = () => {
  const lines = readFileSync(join(root, 'sites/hotel/_headers'), 'utf8').split(/\r?\n/);
  const at = lines.findIndex((l) => l === '/');
  const line = lines.slice(at + 1).find((l) => /^\s+Content-Security-Policy:/.test(l));
  if (at < 0 || line === undefined) throw new Error('sites/hotel/_headers has no CSP under `/`');
  return line.replace(/^\s+Content-Security-Policy:\s*/, '');
};
const CSP = pageCsp();
let tamper = 'off';

createServer((req, res) => {
  const url = new URL(req.url ?? '/', 'http://x');
  if (url.pathname === '/__tamper') {
    tamper = url.searchParams.get('file') ?? 'off';
    res.end(tamper);
    return;
  }
  const route = ROUTES.find(([prefix]) => url.pathname.startsWith(prefix));
  const rel = decodeURIComponent(url.pathname.slice(route?.[0].length ?? 0)) || 'index.html';
  const file = route === undefined ? '' : normalize(join(route[1], rel));
  try {
    if (route === undefined || !file.startsWith(route[1] + sep) || !statSync(file).isFile()) throw new Error('not found');
    const body = readFileSync(file);
    if (tamper !== 'off' && route[0] === '/shapeshift/models/' && rel.startsWith(tamper)) {
      const at = file.endsWith('.wasm') ? 8 : 0;
      body[at] = (body[at] ?? 0) ^ 0xff;
    }
    res.writeHead(200, {
      'content-type': TYPES[extname(file)] ?? 'application/octet-stream',
      'content-security-policy': CSP,
      'permissions-policy': 'camera=(self), microphone=(self)',
      'cache-control': 'no-store',
    });
    res.end(body);
  } catch {
    res.writeHead(404, { 'content-type': 'text/plain' });
    res.end('not found');
  }
}).listen(port, '127.0.0.1', () => console.log(`voice proof server on http://127.0.0.1:${port}`));
