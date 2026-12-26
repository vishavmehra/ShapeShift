// ENV-31 (env.template.md §3.1): _routes.json keeps static assets out of the Functions middleware, and keeps every page and
// every /llm route in. Pages applies the exclude list over the include list; the rules are wildcard paths (`*` = any characters).
// VERIFY IN CLOUDFLARE: that the Pages build honours this file for the proxy project, and that `*` crosses `/` (the matcher below
// assumes both). The local run (npm run smoke:local) shows the same in workerd; only a deploy shows it on the edge.
import { describe, expect, it } from 'vitest';
import routesRaw from '../_routes.json?raw';

interface Routes { version: number; include: string[]; exclude: string[] }
const routes = JSON.parse(routesRaw) as Routes;
const MAX_RULES = 100; // Cloudflare: include and exclude rules together, at most 100
const MAX_RULE_CHARS = 100; // each rule, at most 100 characters

const rx = (rule: string) => new RegExp(`^${rule.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*')}$`);
const excluded = (url: string) => routes.exclude.some((r) => rx(r).test(url));
const included = (url: string) => routes.include.some((r) => rx(r).test(url));
// What the middleware sees: in the include list and not in the exclude list.
const hitsFunctions = (url: string) => included(url) && !excluded(url);

describe('_routes.json shape', () => {
  it('is version 1 with "/*" included, within the platform limits, with no duplicates', () => {
    expect(routes.version).toBe(1);
    expect(routes.include).toEqual(['/*']);
    expect(routes.include.length + routes.exclude.length).toBeLessThanOrEqual(MAX_RULES);
    for (const r of [...routes.include, ...routes.exclude]) {
      expect(r.startsWith('/'), r).toBe(true);
      expect(r.length, r).toBeLessThanOrEqual(MAX_RULE_CHARS);
    }
    expect(new Set(routes.exclude).size).toBe(routes.exclude.length);
  });
});

describe('what reaches the Functions (middleware and /llm routes)', () => {
  it('positive: every proxy route and every page URL form does', () => {
    for (const url of ['/llm/health', '/llm/v1/chat/completions', '/llm/v1/session', '/', '/index.html', '/rooms', '/rooms.html', '/book', '/confirmation.html']) {
      expect(hitsFunctions(url), url).toBe(true);
    }
  });

  it('negative: static assets do not (no session cookie work for a stylesheet, a script, a model file)', () => {
    for (const url of [
      '/css/site.css', '/js/assistant.js', '/runtime/engine.js', '/shapeshift/core.js', '/shapeshift/catalog.schema.json', '/shapeshift/en.json',
      '/copy/en.json', '/data/rooms.json', '/favicon.svg', '/agent-manifest.json', '/seabreeze_hotel.network.json', '/links.json',
      '/.well-known/nsdeploy.json', '/models/moonshine.onnx', '/shapeshift/models/face.task', '/shapeshift/wasm/vision.wasm',
      '/bridge/action-bridge.html', '/licenses/third-party.txt',
    ]) {
      expect(hitsFunctions(url), url).toBe(false);
    }
  });
});

// Every file of the three sites (sorted, relative to the site, no test folders or node_modules), from the file system.
const files = Object.keys(import.meta.glob(['../../../sites/{hotel,taxi,steward}/**/*', '!**/node_modules/**', '!**/test/**']))
  .map((f) => f.slice('../../../sites/'.length).split('/').slice(1).join('/'))
  .sort();

describe('against the real site folders', () => {
  it('the glob found the sites (a wrong path would make the next tests pass for nothing)', () => {
    expect(files.length).toBeGreaterThan(100);
    expect(files).toContain('index.html');
    expect(files).toContain('agent-manifest.json');
  });

  it('every page of every site reaches the middleware, so the first page response sets ss_sid (Stage 1: cookie before the first POST)', () => {
    const pages = files.filter((f) => f.endsWith('.html') && !f.startsWith('bridge/'));
    expect(pages.length).toBeGreaterThanOrEqual(20);
    for (const p of pages) {
      expect(hitsFunctions(`/${p}`), p).toBe(true);
      expect(hitsFunctions(`/${p.replace(/\.html$/, '')}`), p).toBe(true); // the extensionless URL Pages also serves
    }
  });

  it('the only files that still reach the middleware are pages, the .hocon sources, _headers and dotfiles', () => {
    const reach = files.filter((f) => hitsFunctions(`/${f}`));
    const surprising = reach.filter((f) => !/\.html$/.test(f) && !/\.hocon$/.test(f) && f !== '_headers' && !/(^|\/)\./.test(f));
    expect(surprising).toEqual([]);
  });
});
