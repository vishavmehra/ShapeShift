// The language loop of the public pages (tools/lib/render-public.mjs). English is the default and must not change; a second language
// is written only when it is asked for, from the site's own copy tables, and is marked as what it is.
// The Hindi tables are B11's. This test does not judge their words; where one still lacks a key the English page has gained, it
// fills the gap with that English line in a scratch copy of the sites, so the loop is tested whatever state the Hindi is in.
import { cpSync, existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseLocales, renderPublic, reviewState } from '../lib/render-public.mjs';

const repo = resolve(fileURLToPath(new URL('../../', import.meta.url)));
const read = (path) => JSON.parse(readFileSync(join(repo, path), 'utf8'));
const data = read('sites/hotel/data/conformance.json');

let scratch;
beforeAll(() => {
  scratch = mkdtempSync(join(tmpdir(), 'ss-public-'));
  for (const site of ['hotel', 'taxi']) {
    for (const dir of ['src', 'js', 'backend', 'data', 'copy']) if (existsSync(join(repo, 'sites', site, dir))) cpSync(join(repo, 'sites', site, dir), join(scratch, 'sites', site, dir), { recursive: true });
    cpSync(join(repo, 'sites', site, 'glossary.json'), join(scratch, 'sites', site, 'glossary.json'));
    for (const f of readdirSync(join(repo, 'sites', site)).filter((n) => n.endsWith('.network.json'))) writeFileSync(join(scratch, 'sites', site, f), '{}');
  }
  // Fill any key the Hindi table lacks with the English line (a scratch copy only).
  for (const site of ['hotel', 'taxi']) {
    const en = read(`sites/${site}/copy/public.en.json`);
    const hi = read(`sites/${site}/copy/public.hi.json`);
    writeFileSync(join(scratch, 'sites', site, 'copy', 'public.hi.json'), JSON.stringify({ ...en, ...hi }));
  }
});
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

describe('parseLocales', () => {
  it('always starts with English, drops repeats and refuses a language it cannot write', () => {
    expect(parseLocales('')).toEqual(['en']);
    expect(parseLocales('hi')).toEqual(['en', 'hi']);
    expect(parseLocales('hi,en,hi')).toEqual(['en', 'hi']);
    expect(() => parseLocales('fr')).toThrow(/unknown language "fr"/);
  });
});

describe('the English pages (the default)', () => {
  it('write four pages per site, none in another language, and still say only English is available', async () => {
    const out = await renderPublic(data, { root: repo });
    expect(Object.keys(out).sort()).toEqual(['hotel', 'taxi'].flatMap((s) => ['accessibility', 'conformance', 'licenses', 'privacy'].map((p) => `sites/${s}/${p}.html`)).sort());
    const acc = out['sites/hotel/accessibility.html'];
    expect(acc).toContain('Only English is available.');
    expect(acc).not.toContain('hreflang');
    expect(acc).toContain('<html lang="en-IN">');
  });
});

describe('with Hindi asked for', () => {
  let out;
  beforeAll(async () => { out = await renderPublic(data, { root: scratch, locales: ['en', 'hi'] }); });

  it('writes a .hi.html beside each English page, for both sites', () => {
    for (const site of ['hotel', 'taxi']) for (const p of ['accessibility', 'conformance', 'licenses', 'privacy']) {
      expect(out[`sites/${site}/${p}.html`], `${site} ${p} en`).toBeTypeOf('string');
      expect(out[`sites/${site}/${p}.hi.html`], `${site} ${p} hi`).toBeTypeOf('string');
    }
  });

  it('sets the page language, names the sibling pages in the head and links to them', () => {
    const hi = out['sites/hotel/privacy.hi.html'];
    expect(hi).toContain('<html lang="hi-IN">');
    expect(hi).toContain('<link rel="alternate" hreflang="en" href="privacy.html">');
    expect(hi).toContain('<link rel="alternate" hreflang="hi" href="privacy.hi.html">');
    expect(hi).toContain('href="conformance.hi.html"');
    expect(hi).toContain('href="privacy.html" lang="en" hreflang="en"');
    expect(out['sites/hotel/privacy.html']).toContain('href="privacy.hi.html" lang="hi" hreflang="hi"');
    expect(out['sites/hotel/privacy.html']).toContain('<html lang="en-IN">');
  });

  it('every address on a Hindi page that is not a script or another origin is a file that exists or is written', () => {
    const written = new Set(Object.keys(out).map((p) => p.replace(/^sites\//, '')));
    for (const [path, html] of Object.entries(out).filter(([p]) => p.endsWith('.hi.html'))) {
      const site = path.split('/')[1];
      for (const [, href] of html.matchAll(/<(?:a|link)\b[^>]*\bhref="([^"#?]+)"/g)) {
        if (/^https?:/.test(href)) continue;
        const known = written.has(`${site}/${href}`) || existsSync(join(repo, 'sites', site, href));
        expect(known, `${path} links to ${href}`).toBe(true);
      }
    }
  });

  it('marks English that is English by nature, and says the Hindi is not reviewed while the table says pending', () => {
    const hi = out['sites/hotel/conformance.hi.html'];
    expect(hi).toMatch(/<span lang="en">1\.1\.1 Non-text Content \(A\)<\/span>/);
    const state = reviewState(read('sites/hotel/copy/public.hi.json'));
    expect(hi.includes('class="notice"')).toBe(state === 'pending');
  });

  it('makes the English pages truthful about the languages: Hindi is there, and it is a draft', () => {
    const acc = out['sites/hotel/accessibility.html'];
    expect(acc).not.toContain('Only English is available.');
    expect(acc).toContain('English and Hindi are available.');
  });

  it('never claims conformance, in any language, in what it adds', () => {
    for (const html of Object.values(out)) expect(html).not.toMatch(/\b(compliant|certified)\b/i);
  });
});

describe('a Hindi table that lacks a key', () => {
  it('stops the build instead of showing English or a key', async () => {
    const broken = mkdtempSync(join(tmpdir(), 'ss-public-broken-'));
    try {
      cpSync(scratch, broken, { recursive: true });
      const path = join(broken, 'sites', 'hotel', 'copy', 'public.hi.json');
      const table = JSON.parse(readFileSync(path, 'utf8'));
      delete table['conf.how.p'];
      writeFileSync(path, JSON.stringify(table));
      await expect(renderPublic(data, { root: broken, locales: ['en', 'hi'], sites: ['hotel'] })).rejects.toThrow(/Missing copy key: conf\.how\.p/);
    } finally {
      rmSync(broken, { recursive: true, force: true });
    }
  });
});
