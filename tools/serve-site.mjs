#!/usr/bin/env node
// Serves one site folder for the Stage 1 rehearsal: its files, plus the response headers its own
// `_headers` file asks Cloudflare Pages to send. Upstream's serve_site.mjs sends its own CORS
// header instead, so a missing or wrong rule in our `_headers` would pass unnoticed there.
//   node tools/serve-site.mjs <site folder> [--port 8080]      listens on 127.0.0.1 only
// Prints `Open http://127.0.0.1:<port>/` once it listens (--port 0 picks a free port).
// Models Pages as `sites/hotel/test/headers.test.mjs` does: "*" is a splat, ":name" matches one
// path segment, every matching rule applies, and a header several rules set is joined with a comma.
// VERIFY IN CLOUDFLARE: the matching and joining rules above, and that /rooms serves rooms.html.
import { createServer } from 'node:http';
import { readFile, realpath, stat } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
  '.woff2': 'font/woff2',
};

/** Rules in file order: { re, headers: [[name, value]] }. "#" starts a comment line. */
export function parseHeaders(text) {
  const rules = [];
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim() || line.trimStart().startsWith('#')) continue;
    if (!/^\s/.test(line)) {
      const source = line.trim().replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/:[A-Za-z_]\w*/g, '[^/]+');
      rules.push({ re: new RegExp(`^${source}$`), headers: [] });
    } else if (rules.length > 0) {
      const at = line.indexOf(':');
      if (at > 0) rules.at(-1).headers.push([line.slice(0, at).trim(), line.slice(at + 1).trim()]);
    }
  }
  return rules;
}

/** The headers one URL path gets: every matching rule applies; repeated names are comma-joined. */
export function headersFor(rules, urlPath) {
  const out = new Map();
  for (const rule of rules.filter((r) => r.re.test(urlPath))) {
    for (const [name, value] of rule.headers) {
      const key = name.toLowerCase();
      out.set(key, out.has(key) ? { name, value: `${out.get(key).value}, ${value}` } : { name, value });
    }
  }
  return [...out.values()].map(({ name, value }) => [name, value]);
}

async function main(argv) {
  const args = [...argv];
  const portAt = args.indexOf('--port');
  const port = portAt >= 0 ? Number(args.splice(portAt, 2)[1]) : 8080;
  const [folder, extra] = args;
  if (!folder || extra !== undefined || !Number.isInteger(port) || port < 0 || port > 65535) {
    console.error('Usage: node tools/serve-site.mjs <site folder> [--port 8080]');
    return 2;
  }
  const root = await realpath(folder);
  const inside = (p) => p === root || p.startsWith(root + path.sep);
  const send = (req, res, status, headers, body) => {
    res.writeHead(status, headers);
    res.end(req.method === 'HEAD' ? undefined : body);
  };

  const server = createServer(async (req, res) => {
    try {
      const urlPath = new URL(req.url ?? '/', 'http://x').pathname;
      if (req.method !== 'GET' && req.method !== 'HEAD') return send(req, res, 405, { Allow: 'GET, HEAD' }, 'Method not allowed');
      const decoded = decodeURIComponent(urlPath);
      if (decoded.includes('\0')) return send(req, res, 403, {}, 'Forbidden');
      let file = path.resolve(root, `.${path.sep}${decoded}`);
      if (!inside(file)) return send(req, res, 403, {}, 'Forbidden');
      // Re-read each request: the rules change when `_headers` does, with no restart.
      const rules = parseHeaders(await readFile(path.join(root, '_headers'), 'utf8').catch(() => ''));
      let info = await stat(file).catch(() => null);
      if (info === null && !path.extname(file)) {
        file += '.html'; // Pages serves /rooms from rooms.html
        info = await stat(file).catch(() => null);
      }
      if (info?.isDirectory()) {
        if (!urlPath.endsWith('/')) return send(req, res, 301, { Location: `${urlPath}/` }, '');
        file = path.join(file, 'index.html');
        info = await stat(file).catch(() => null);
      }
      if (info === null || !info.isFile()) return send(req, res, 404, {}, 'Not found');
      const real = await realpath(file);
      if (!inside(real)) return send(req, res, 403, {}, 'Forbidden');
      const headers = Object.fromEntries(headersFor(rules, urlPath));
      headers['Content-Type'] = TYPES[path.extname(real).toLowerCase()] ?? 'application/octet-stream';
      send(req, res, 200, headers, await readFile(real));
    } catch {
      if (!res.headersSent) send(req, res, 500, {}, 'Server error');
    }
  });
  server.listen(port, '127.0.0.1');
  await new Promise((resolve, reject) => server.once('listening', resolve).once('error', reject));
  console.log(`Open http://127.0.0.1:${server.address().port}/`);
  return 0;
}

// Importing the file (the test does) must not start a server.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = await main(process.argv.slice(2));
}
