// Static checks on how the pages and the engine load (gaps T-452, T-458, T-459; performance.md §3.2 loading, §9B mobile, §9F anti-patterns).
// They read the sources, not a browser, so a regression shows up in the unit run. Each rule has a scanner and a negative case that proves the
// scanner can fail. Behaviour that needs a browser lives in tests/perf (PF-07 no engine before a choice, PF-11 no model without an opt-in).
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const REPO = fileURLToPath(new URL('../../../../', import.meta.url));
const SITES = ['hotel', 'taxi', 'steward'] as const;

// ---- scanners (pure) ------------------------------------------------------------------------------------------------------------------
/** Every `<script src=...>` tag that blocks the parser: not a module (modules are deferred), not defer, not async. */
export const blockingScripts = (html: string): string[] =>
  (html.match(/<script\b[^>]*\bsrc=[^>]*>/gi) ?? []).filter((tag) => !/\btype="module"/i.test(tag) && !/\b(defer|async)\b/i.test(tag));
/** Every preload, modulepreload or prefetch link whose target is under /shapeshift/ (the engine, the audit bundle, the voice and head chunks, the models). */
export const enginePreloads = (html: string): string[] =>
  (html.match(/<link\b[^>]*\brel="(?:modulepreload|preload|prefetch)"[^>]*>/gi) ?? []).filter((tag) => /\bhref="[^"]*shapeshift\//i.test(tag));
/** The viewport meta's content, or undefined when the page has none. */
export const viewportOf = (html: string): string | undefined => /<meta\b[^>]*\bname="viewport"[^>]*\bcontent="([^"]*)"/i.exec(html)?.[1];
const noComments = (css: string): string => css.replace(/\/\*[\s\S]*?\*\//g, '');
/** Declarations and calls that move something on its own: CSS animation and transition, keyframes, the Web Animations call. */
export const motionIn = (source: string): string[] => noComments(source).match(/@keyframes\b|(?<![\w-])animation(?:-[a-z-]+)?\s*:|(?<![\w-])transition(?:-[a-z-]+)?\s*:|\.animate\s*\(/g) ?? [];
/** `setInterval(` outside comments: a poll. */
export const pollsIn = (ts: string): string[] =>
  ts.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1').match(/(?<![\w$.])setInterval\s*\(/g) ?? [];

// ---- the repository ------------------------------------------------------------------------------------------------------------------
const pages = SITES.flatMap((site) =>
  readdirSync(join(REPO, 'sites', site)).filter((f) => f.endsWith('.html')).map((f) => ({ name: `${site}/${f}`, html: readFileSync(join(REPO, 'sites', site, f), 'utf8') })),
);
const coreFiles = (ext: string): { name: string; text: string }[] =>
  readdirSync(join(REPO, 'packages/core/src'), { recursive: true, encoding: 'utf8' })
    .filter((f) => f.endsWith(ext))
    .map((f) => ({ name: f, text: readFileSync(join(REPO, 'packages/core/src', f), 'utf8') }));

describe('how the pages load the engine (T-452)', () => {
  it('finds the pages (the checks below see something)', () => {
    expect(pages.length).toBeGreaterThanOrEqual(20);
    expect(pages.every((p) => p.html.includes('<html'))).toBe(true);
  });

  it('no page has a script that blocks the parser: every one is a module, or deferred, or async', () => {
    expect(pages.flatMap((p) => blockingScripts(p.html).map((t) => `${p.name}: ${t}`))).toEqual([]);
  });

  // performance.md §3.2 says the engine is "loaded defer / modulepreload". A modulepreload would fetch it before a mode is chosen, which PF-07 and
  // the D-33 rule forbid, so the shipped design is: a module script for the page's own glue, the engine by dynamic import after the choice.
  it('no page preloads the engine or a model: they are fetched after a choice only (PF-07, PF-11)', () => {
    expect(pages.flatMap((p) => enginePreloads(p.html).map((t) => `${p.name}: ${t}`))).toEqual([]);
  });

  it('the hotel reaches the engine through a dynamic import only, never a static one', () => {
    const glue = readFileSync(join(REPO, 'sites/hotel/js/shaped.js'), 'utf8');
    expect(glue).toMatch(/import\(\s*["']\.\.\/shapeshift\/shapeshift\.js["']\s*\)/);
    expect(glue).not.toMatch(/^\s*import\b[^(]*from\s*["'][^"']*shapeshift\//m);
  });

  it('negative: the scanners catch a blocking script, accept module, defer and async, and catch an engine preload', () => {
    expect(blockingScripts('<script src="a.js"></script>')).toHaveLength(1);
    for (const ok of ['<script type="module" src="a.js">', '<script defer src="a.js">', '<script src="a.js" async>']) expect(blockingScripts(ok)).toEqual([]);
    expect(enginePreloads('<link rel="modulepreload" href="shapeshift/shapeshift.js">')).toHaveLength(1);
    expect(enginePreloads('<link rel="preload" href="css/site.css" as="style">')).toEqual([]);
  });
});

describe('the pages on a phone (T-459)', () => {
  it('every page has a viewport meta of device width that leaves zoom alone (no 300 ms tap delay, WCAG 1.4.4)', () => {
    for (const p of pages) {
      const content = viewportOf(p.html);
      expect(content, p.name).toBeDefined();
      expect(content, p.name).toMatch(/width=device-width/);
      expect(content, p.name).not.toMatch(/user-scalable|maximum-scale|minimum-scale/i);
    }
  });

  it('negative: a viewport that stops zoom, or none, is caught', () => {
    expect(viewportOf('<meta name="viewport" content="width=device-width, maximum-scale=1">')).toMatch(/maximum-scale/);
    expect(viewportOf('<html></html>')).toBeUndefined();
  });

  // Head pause when the tab is hidden: packages/core/test/input/head/loop.test.ts "a hidden tab pauses it and a visible one resumes it".
  // The warning before a big download: tests/voice/voice-chunk.pw.ts ("The download is about N MB" before any byte is fetched).
});

describe('anti-patterns in the engine (T-458; innerHTML and its kin are guarded by H8 in tools/check-hygiene-privacy.mjs)', () => {
  it('nothing polls: no setInterval in the engine', () => {
    expect(coreFiles('.ts').flatMap((f) => pollsIn(f.text).map(() => f.name))).toEqual([]);
  });

  it('nothing animates on a screen change: no animation, transition or keyframes in the engine stylesheets, no Web Animations call in its code', () => {
    const found = [...coreFiles('.css'), ...coreFiles('.ts')].flatMap((f) => motionIn(f.text).map((m) => `${f.name}: ${m.trim()}`));
    expect(found).toEqual([]);
  });

  it('negative: the scanners catch a poll, a transition and a keyframe, and ignore the word in a comment', () => {
    expect(pollsIn('setInterval(tick, 10)')).toHaveLength(1);
    expect(pollsIn('// we never setInterval( here\n/* setInterval( */ const a = 1;')).toEqual([]);
    expect(motionIn('a { transition: color 1s; }')).toHaveLength(1);
    expect(motionIn('@keyframes spin { }')).toHaveLength(1);
    expect(motionIn('el.animate([], 100)')).toHaveLength(1);
    expect(motionIn('/* nothing animates: no transition: here */ a { color: red; }')).toEqual([]);
  });
});
