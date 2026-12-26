// The static server behind `shapeshift audit`: it serves the audit page's folder over http under the site's own page policy, read from the
// site's `_headers` (Cloudflare Pages format), so the audit runs under the CSP a visitor's browser would enforce. Site-driven: the page policy is
// the one the rule for `/` carries (every page rule of a site names the same one), else the first page rule that has a Trusted Types directive.
// The audit's own Trusted Types policy name is added when the file lacks it. Nothing here is hotel-specific. Serves only files inside `base`.
import { createReadStream, existsSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { extname, join, normalize, resolve, sep } from 'node:path';
import { AUDIT_TRUSTED_POLICY } from './config';

const TYPES: Readonly<Record<string, string>> = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8' };
const CSP = 'Content-Security-Policy:';

/** Paths that are assets or workers, not pages: their policies are not the page's. */
const NOT_A_PAGE = /^\/(bridge|runtime|shapeshift|attest|\.well-known)\b|\.(js|json)$/;

/** The page Content-Security-Policy of a `_headers` file, or undefined when it has none. */
export function pageCsp(headers: string): string | undefined {
  const lines = headers.split(/\r?\n/);
  const rules: { path: string; csp: string }[] = [];
  lines.forEach((line, i) => {
    if (line.trim() === '' || /^\s/.test(line) || line.startsWith('#')) return;
    // A rule's headers are the indented lines right under it, up to the next rule.
    const body: string[] = [];
    for (const l of lines.slice(i + 1)) {
      if (l.trim() !== '' && !/^\s/.test(l)) break;
      body.push(l.trim());
    }
    const csp = body.find((l) => l.startsWith(CSP));
    if (csp !== undefined) rules.push({ path: line.trim(), csp: csp.slice(CSP.length).trim() });
  });
  const chosen = rules.find((r) => r.path === '/') ?? rules.find((r) => !NOT_A_PAGE.test(r.path) && /\btrusted-types\b/.test(r.csp));
  if (chosen === undefined) return undefined;
  return chosen.csp.split(/\s+/).includes(AUDIT_TRUSTED_POLICY) ? chosen.csp : chosen.csp.replace(/(trusted-types [^;]*)/, `$1 ${AUDIT_TRUSTED_POLICY}`);
}

export interface AuditServer {
  readonly origin: string;
  readonly csp: string;
  close(): Promise<void>;
}

/** Serve `base` on a free local port under `csp`. */
export async function startServer(base: string, csp: string): Promise<AuditServer> {
  const root = resolve(base);
  const server = createServer((req, res) => {
    const path = normalize(decodeURIComponent((req.url ?? '/').split('?')[0] ?? '/')).replace(/^[/\\]+/, '');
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
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  return {
    origin: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    csp,
    close: () => new Promise<void>((done) => server.close(() => done())),
  };
}
