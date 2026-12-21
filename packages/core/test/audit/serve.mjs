// Test server for the audit fixture: serves fixture/ over http with the hotel's real page CSP.
// Plain .mjs (typed by serve.d.mts) because the core tsconfig carries no Node types.
import { createReadStream, existsSync, readFileSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join, normalize, resolve, sep } from 'node:path';

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8' };
const TRUSTED = 'ss-audit-axe';

/** The /room* page CSP of sites/hotel/_headers, plus the audit policy name if the file lacks it yet. */
export function hotelCsp(headers) {
  const lines = headers.split(/\r?\n/);
  const rule = lines.findIndex((l) => l.trim() === '/room*');
  const csp = lines.slice(rule + 1).map((l) => l.trim()).find((l) => l.startsWith('Content-Security-Policy:'));
  if (rule < 0 || csp === undefined) throw new Error('sites/hotel/_headers has no /room* Content-Security-Policy');
  const policy = csp.slice('Content-Security-Policy:'.length).trim();
  return policy.split(/\s+/).includes(TRUSTED) ? policy : policy.replace(/(trusted-types [^;]*)/, `$1 ${TRUSTED}`);
}

export async function startServer({ base, headersFile }) {
  const root = resolve(base);
  const csp = hotelCsp(readFileSync(headersFile, 'utf8'));
  const server = createServer((req, res) => {
    const path = normalize(decodeURIComponent((req.url ?? '/').split('?')[0])).replace(/^[/\\]+/, '');
    const file = resolve(join(root, path === '' ? 'index.html' : path));
    if (!file.startsWith(root + sep) || !existsSync(file) || !statSync(file).isFile()) {
      res.writeHead(404).end();
      return;
    }
    res.writeHead(200, {
      'Content-Type': TYPES[extname(file)] ?? 'application/octet-stream',
      'Content-Security-Policy': csp,
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'no-store',
    });
    createReadStream(file).pipe(res);
  });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  return {
    origin: `http://127.0.0.1:${server.address().port}`,
    csp,
    close: () => new Promise((done) => server.close(() => done())),
  };
}
