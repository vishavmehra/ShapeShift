// `shapeshift floor`: axe-core on each of the site's own .html pages, in headless Chromium, at the two
// reference viewports. The pages are served from the site folder as they are, with the engine's
// /shapeshift/ files blocked: this measures the original, not the shaped page (accessibility.md section 9).
// Requests to any other origin are refused, so the scan reads nothing from the network. axe is the
// self-hosted copy (node_modules), never a CDN. Only rule ids, impact and counts leave this file.
import { createReadStream, existsSync, readdirSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { extname, join, normalize, resolve, sep } from 'node:path';
import { AXE_TAGS_CI } from '../../core/src/audit/axe-runner';
import { FLOOR_PAGE, MIME, PINNED_LOCALE, PINNED_TIMEZONE, REFERENCE_VIEWPORTS } from './config';
import { CliError } from './errors';
import type { FloorFile, FloorPage, FloorViolation } from './floor-file';
import { AUDIT_MSG } from './messages';
import { FLOOR_MSG } from './messages-owner';

/** The slice of an axe result this file reads, reduced inside the page so only plain data crosses back. */
interface PageResult {
  readonly version: string;
  readonly violations: readonly FloorViolation[];
  readonly incomplete: readonly string[];
}

function serve(root: string): Promise<{ origin: string; close: () => Promise<void> }> {
  const server = createServer((req, res) => {
    let path: string;
    try {
      path = normalize(decodeURIComponent((req.url ?? '/').split('?')[0] ?? '')).replace(/^[/\\]+/, '');
    } catch {
      res.writeHead(400).end();
      return;
    }
    const file = resolve(join(root, path === '' ? 'index.html' : path));
    if (!file.startsWith(root + sep) || !existsSync(file) || !statSync(file).isFile()) {
      res.writeHead(404).end();
      return;
    }
    res.writeHead(200, { 'Content-Type': MIME[extname(file)] ?? 'application/octet-stream', 'Cache-Control': 'no-store' });
    createReadStream(file).pipe(res);
  });
  return new Promise((done) => {
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      const port = typeof address === 'object' && address !== null ? address.port : 0;
      done({ origin: `http://127.0.0.1:${port}`, close: () => new Promise((closed) => server.close(() => closed())) });
    });
  });
}

export async function scanFloor(siteDir: string, site: string): Promise<FloorFile> {
  const root = resolve(siteDir);
  const pages = readdirSync(root).filter((f) => FLOOR_PAGE.test(f) && statSync(join(root, f)).isFile()).sort();
  if (pages.length === 0) throw new CliError(FLOOR_MSG.noPages);
  const axePath = createRequire(import.meta.url).resolve('axe-core/axe.min.js');
  const server = await serve(root);
  // VERIFY IN PLAYWRIGHT: chromium.launch, newContext({ bypassCSP }), context.route, page.addScriptTag({ path }).
  const { chromium } = await import('@playwright/test');
  let browser;
  try {
    browser = await chromium.launch();
  } catch {
    await server.close();
    throw new CliError(AUDIT_MSG.noBrowser);
  }
  try {
    const found = new Map<string, { rules: Map<string, FloorViolation>; incomplete: Set<string> }>(pages.map((p) => [p, { rules: new Map(), incomplete: new Set() }]));
    let version = 'unknown';
    for (const viewport of REFERENCE_VIEWPORTS) {
      // bypassCSP: the scan injects axe into the page; the site's own policy is not what is measured here.
      const context = await browser.newContext({ viewport, locale: PINNED_LOCALE, timezoneId: PINNED_TIMEZONE, colorScheme: 'light', reducedMotion: 'reduce', bypassCSP: true });
      await context.route('**/*', (route) => {
        const url = new URL(route.request().url());
        return url.origin === server.origin && !url.pathname.startsWith('/shapeshift/') ? route.continue() : route.abort();
      });
      for (const name of pages) {
        const page = await context.newPage();
        await page.goto(`${server.origin}/${name}`, { waitUntil: 'networkidle' });
        await page.addScriptTag({ path: axePath });
        const result = await page.evaluate(async (tags): Promise<PageResult> => {
          const axe = (window as unknown as { axe: { version: string; run: (c: Document, o: unknown) => Promise<{ violations: { id: string; impact?: string | null; nodes: unknown[] }[]; incomplete: { id: string }[] }> } }).axe;
          const r = await axe.run(document, { runOnly: { type: 'tag', values: tags } });
          return {
            version: axe.version,
            violations: r.violations.map((v) => ({ rule: v.id, impact: v.impact ?? 'unknown', nodes: v.nodes.length })),
            incomplete: r.incomplete.map((i) => i.id),
          };
        }, [...AXE_TAGS_CI]);
        version = result.version;
        const into = found.get(name);
        for (const v of result.violations) {
          const old = into?.rules.get(v.rule);
          into?.rules.set(v.rule, { ...v, nodes: Math.max(v.nodes, old?.nodes ?? 0) });
        }
        for (const i of result.incomplete) into?.incomplete.add(i);
        await page.close();
      }
      await context.close();
    }
    const out: FloorPage[] = pages.map((p) => ({
      page: p,
      violations: [...(found.get(p)?.rules.values() ?? [])].sort((a, b) => (a.rule < b.rule ? -1 : 1)),
      incomplete: [...(found.get(p)?.incomplete ?? [])].sort(),
    }));
    return { v: 1, site, engine: `axe-core ${version}`, viewports: REFERENCE_VIEWPORTS.map((v) => `${v.width}x${v.height}`), pages: out };
  } finally {
    await browser.close();
    await server.close();
  }
}
