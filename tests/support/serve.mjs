// Zero-dependency static server for the e2e suite (R8: no npm packages).
// One process, one port per site, so each site keeps its own origin (separate localStorage,
// no cross-site leakage: R6) and root-absolute URLs work as in production.
//   node tests/support/serve.mjs hotel=8781 taxi=8782 steward=8783
// Serves sites/<name>/ read-only on 127.0.0.1. GET and HEAD only, no directory listing, no
// path escape. A site folder that does not exist yet answers 404 on its port.
// /__seams__/ on any port serves tests/seams/ (the seam test page and its bundle), so that page is
// same-origin with the site and can import its real runtime. Nothing under sites/ is touched.
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { createServer } from 'node:http';
import { dirname, extname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const SITES_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', 'sites');
const SEAMS_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'seams');
const SEAMS_PREFIX = '/__seams__/';
const HOST = '127.0.0.1';

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
  '.wasm': 'application/wasm',
};

const reply = (res, status, text) => {
  res.writeHead(status, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(text);
};

function handler(root) {
  return async (req, res) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') return reply(res, 405, 'Method not allowed');
    let pathname;
    try {
      pathname = decodeURIComponent(new URL(req.url ?? '/', 'http://x').pathname);
    } catch {
      return reply(res, 400, 'Bad request');
    }
    if (pathname.includes('\0')) return reply(res, 400, 'Bad request');
    let base = root;
    if (pathname.startsWith(SEAMS_PREFIX)) {
      base = SEAMS_DIR;
      pathname = pathname.slice(SEAMS_PREFIX.length - 1);
    }
    let file = resolve(join(base, pathname));
    if (file !== base && !file.startsWith(base + sep)) return reply(res, 403, 'Forbidden');
    let info = await stat(file).catch(() => null);
    if (info?.isDirectory()) {
      if (!pathname.endsWith('/')) {
        res.writeHead(301, { Location: `${pathname}/`, 'Cache-Control': 'no-store' });
        return res.end();
      }
      file = join(file, 'index.html'); // no listing: a folder without index.html is a 404
      info = await stat(file).catch(() => null);
    }
    if (!info?.isFile()) return reply(res, 404, 'Not found');
    res.writeHead(200, {
      'Content-Type': MIME[extname(file).toLowerCase()] ?? 'application/octet-stream',
      'Content-Length': info.size,
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    });
    if (req.method === 'HEAD') return res.end();
    createReadStream(file).on('error', () => res.destroy()).pipe(res);
  };
}

const sites = process.argv.slice(2).map((arg) => arg.split('='));
if (sites.length === 0 || sites.some(([name, port]) => !/^[a-z]+$/.test(name) || !(Number(port) > 0))) {
  console.error('usage: node serve.mjs <site>=<port> [<site>=<port> ...]');
  process.exit(2);
}
for (const [name, port] of sites) {
  const server = createServer(handler(resolve(SITES_DIR, name)));
  server.on('error', (err) => {
    console.error(`static server for ${name} on ${HOST}:${port} failed: ${err.message}`);
    process.exit(1);
  });
  server.listen(Number(port), HOST, () => console.log(`${name}: http://${HOST}:${port}/`));
}
