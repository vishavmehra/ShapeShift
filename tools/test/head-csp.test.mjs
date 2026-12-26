// D-154 guard: MediaPipe 1.5.0 posts usage metrics to https://odml.pa.googleapis.com/v1/log when a task closes and has
// no switch for it. The only thing that stops it is the page's connect-src, so no site's `_headers` may ever let that
// host through, and every page that may use the camera (Permissions-Policy camera=(self)) must have a CSP that says so.
// The checker below is the same one the negative controls run on, so it is proven able to fail.
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const TELEMETRY = 'https://odml.pa.googleapis.com/v1/log';

/** Cloudflare `_headers`: an unindented path line, then indented `Name: value` lines. */
function parseHeaders(text) {
  const blocks = [];
  for (const raw of text.split(/\r?\n/)) {
    if (raw.trim() === '' || raw.trimStart().startsWith('#')) continue;
    if (!/^\s/.test(raw)) {
      blocks.push({ path: raw.trim(), headers: {} });
      continue;
    }
    const at = raw.indexOf(':');
    if (at > 0 && blocks.length > 0) blocks.at(-1).headers[raw.slice(0, at).trim().toLowerCase()] = raw.slice(at + 1).trim();
  }
  return blocks;
}

/** The sources that decide `connect-src`: its own list, else default-src's, else null (nothing restricts it). */
function connectSources(csp) {
  const dirs = new Map(csp.split(';').map((d) => d.trim().split(/\s+/)).filter((p) => p[0]).map((p) => [p[0].toLowerCase(), p.slice(1)]));
  return dirs.get('connect-src') ?? dirs.get('default-src') ?? null;
}

/** Does the CSP source list let a request to `url` through? 'self' is the site's own origin, which this is not. */
function allows(sources, url) {
  if (sources === null) return true;
  const target = new URL(url);
  return sources.some((src) => {
    if (src.startsWith("'")) return false;
    if (src === '*') return true;
    if (/^[a-z][a-z0-9+.-]*:$/i.test(src)) return src.toLowerCase() === target.protocol; // a bare scheme: https:
    const host = src.replace(/^[a-z][a-z0-9+.-]*:\/\//i, '').replace(/[/:].*$/, '').toLowerCase();
    if (host.startsWith('*.')) return target.hostname.endsWith(host.slice(1));
    return host === target.hostname;
  });
}

/** Every problem with one parsed `_headers` file, as readable lines. */
function problems(site, blocks) {
  const out = [];
  for (const { path, headers } of blocks) {
    const csp = headers['content-security-policy'];
    const camera = /camera=\(([^)]*)\)/.exec(headers['permissions-policy'] ?? '')?.[1]?.split(/\s+/).includes('self') ?? false;
    const where = `${site} ${path}`;
    if (camera && csp === undefined) out.push(`${where}: camera=(self) but no Content-Security-Policy`);
    if (csp === undefined) continue;
    const sources = connectSources(csp);
    if (allows(sources, TELEMETRY)) out.push(`${where}: connect-src lets ${TELEMETRY} through`);
    for (const src of sources ?? []) {
      if (/odml/i.test(src)) out.push(`${where}: connect-src names an odml host (${src})`);
      if (/^(https?:\/\/)?\*\.googleapis\.com/i.test(src)) out.push(`${where}: connect-src has the wildcard ${src}`);
    }
  }
  return out;
}

const sitesDir = join(root, 'sites');
const withHeaders = readdirSync(sitesDir).filter((s) => existsSync(join(sitesDir, s, '_headers')));
const parsed = (site) => parseHeaders(readFileSync(join(sitesDir, site, '_headers'), 'utf8'));

describe('no site CSP lets the MediaPipe telemetry host through', () => {
  it('there are sites to check', () => expect(withHeaders).toContain('hotel'));

  it.each(withHeaders)('sites/%s/_headers', (site) => expect(problems(site, parsed(site))).toEqual([]));

  it('a head page is any block with camera=(self); it has a CSP that blocks the host', () => {
    const head = withHeaders.flatMap((site) => parsed(site).filter((b) => /camera=\([^)]*\bself\b/.test(b.headers['permissions-policy'] ?? '')).map((b) => `${site} ${b.path}`));
    expect(head.length).toBeGreaterThan(0); // the hotel's pages
  });

  it('every site that gets the head models allows the camera, so the rule above covers it', () => {
    const lock = JSON.parse(readFileSync(join(root, 'tools/models.lock.json'), 'utf8'));
    for (const site of lock.features.head.sites.filter((s) => withHeaders.includes(s))) {
      const pages = parsed(site).filter((b) => b.headers['content-security-policy']?.includes('script-src'));
      expect(pages.length, `sites/${site} has no page CSP`).toBeGreaterThan(0);
      expect(pages.some((b) => /camera=\([^)]*\bself\b/.test(b.headers['permissions-policy'] ?? '')), `sites/${site} ships head models but never allows the camera`).toBe(true);
    }
  });
});

describe('the checker catches each way the host could get through (negative controls)', () => {
  const page = (csp, extra = '') => parseHeaders(`/\n  Content-Security-Policy: ${csp}\n  Permissions-Policy: camera=(self)${extra}\n`);
  const GOOD = "default-src 'self'; connect-src 'self' https://api.openai.com https://generativelanguage.googleapis.com";

  it('a good policy is clean, including an explicit googleapis host that is not the telemetry one', () => expect(problems('t', page(GOOD))).toEqual([]));

  it.each([
    ['a *.googleapis.com wildcard', "connect-src 'self' https://*.googleapis.com"],
    ['a bare wildcard', "connect-src 'self' *"],
    ['a bare scheme', "connect-src 'self' https:"],
    ['the host itself', "connect-src 'self' https://odml.pa.googleapis.com"],
    ['an odml wildcard sibling', "connect-src 'self' https://*.pa.googleapis.com"],
    ['a default-src that lets it through when connect-src is absent', 'default-src https://*.googleapis.com'],
    ['no restriction at all', "script-src 'self'"],
  ])('%s is reported', (_name, csp) => expect(problems('t', page(csp)).length).toBeGreaterThan(0));

  it('a head page with no CSP is reported', () => {
    expect(problems('t', parseHeaders('/\n  Permissions-Policy: camera=(self)\n'))).toEqual(['t /: camera=(self) but no Content-Security-Policy']);
  });

  it('a page that never allows the camera still has to block the host', () => {
    expect(problems('t', parseHeaders("/\n  Content-Security-Policy: connect-src *\n  Permissions-Policy: camera=()\n")).length).toBeGreaterThan(0);
  });
});
