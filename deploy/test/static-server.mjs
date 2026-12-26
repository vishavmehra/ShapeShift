// A tiny local stand-in for a deployed Pages site, for the deploy tests: serves sites/<site>/ with the headers its _headers file sets (the reader
// is deploy/lib.mjs, which models Cloudflare), so the checks run against the real files. `tweak(path, res)` lets a test break one answer.
import { existsSync, readFileSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { dirname, extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expectedHeaders, parseHeaders } from '../lib.mjs';

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const TYPES = { '.html': 'text/html; charset=utf-8', '.json': 'application/json', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml' };

/** Starts the server; resolves { base, close }. `tweak({ path, status, headers, body })` may return a replacement for that object. */
export async function serveSite(site, tweak = (answer) => answer) {
  const dir = join(ROOT, 'sites', site);
  const rules = parseHeaders(readFileSync(join(dir, '_headers'), 'utf8'));
  const server = createServer((req, res) => {
    const path = new URL(req.url ?? '/', 'http://x').pathname;
    const rel = path === '/' ? 'index.html' : decodeURIComponent(path.slice(1));
    const file = [rel, `${rel}.html`].map((f) => join(dir, f)).find((f) => existsSync(f) && statSync(f).isFile());
    let answer = file
      ? { path, status: 200, headers: { 'Content-Type': TYPES[extname(file)] ?? 'application/octet-stream', ...Object.fromEntries(expectedHeaders(rules, path)) }, body: readFileSync(file) }
      : { path, status: 404, headers: {}, body: Buffer.from('not found') };
    answer = tweak(answer) ?? answer;
    res.writeHead(answer.status, answer.headers);
    res.end(answer.body);
  });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  return { base: `http://127.0.0.1:${server.address().port}`, close: () => new Promise((ok) => server.close(ok)) };
}
