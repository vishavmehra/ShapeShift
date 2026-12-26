// T-793 (plain language, digits for numbers, no unexplained abbreviations), T-795 (WCAG 2.4.6 headings describe their topic) and
// T-809 (WCAG 2.4.4 link purpose): the part of the copy review a script can hold. It reads the English copy of the engine and the
// three sites, and the headings and links of the original pages (the committed HTML). It cannot judge whether a sentence is plain or
// a heading is the right one; those are in scratchpad/integration/b3b/copy-review.txt. It only stops the mechanical regressions.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const root = join(fileURLToPath(import.meta.url), '../../..');
const COPY = ['packages/core/src/copy/en.json', 'sites/hotel/copy/en.json', 'sites/taxi/copy/en.json', 'sites/steward/copy/en.json'];

/** Visible strings only: every { text } entry, minus the lexicons the voice matcher reads, the debug panel and the notes written for the agent. */
const AGENT_SIDE = /^(input\.voice\.(word|ordinal|cmd|alias)\.|debug\.|reason\.|request\.refuse\.)/;
const strings = (file) =>
  Object.entries(JSON.parse(readFileSync(join(root, file), 'utf8')))
    .filter(([key, v]) => typeof v?.text === 'string' && !AGENT_SIDE.test(`${key}.`))
    .map(([key, v]) => ({ file, key, text: v.text }));
const all = COPY.flatMap(strings);
const plain = (text) => text.replace(/⟦[^⟧]*⟧/g, '').replace(/\s+/g, ' ').trim();
const words = (text) => plain(text).split(' ').filter(Boolean).length;
const show = (list) => list.map((s) => `${s.file.replace(/^(packages|sites)\//, '')} ${s.key}: ${plain(s.text).slice(0, 70)}`);

// A link whose text says nothing about where it goes (WCAG 2.4.4). Link text alone must carry the purpose, or the sentence it sits in.
const GENERIC_LINK = /^(click here|click|here|more|read more|learn more|more info|info|details|link|this link|this page|go|page)\.?$/i;
// Counts written as words (two to ninety): digits are easier to read. "one" is left alone: it is also a pronoun and an idiom ("one moment").
const NUMBER_WORD = /\b(two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred|thousand)\b/i;
// Abbreviations that need explaining. The unit symbols cm, km, MB and % are on every ruler and phone and stay.
const ABBREVIATION = /\b(px|e\.g\.|i\.e\.|etc\.?|approx\.?|vs\.?|mins?|hrs?)(?![\w-])/i;
// A heading of one word names its topic well only when the word is the topic. Each of these was read and accepted (copy-review.txt).
const ONE_WORD_HEADINGS = ['Questions', 'Help', 'Rooms', 'Privacy', 'Cookie', 'SHAPESHIFT', 'axe-core'];

describe('the English copy (core, hotel, taxi, Steward)', () => {
  it('reads the four files', () => expect(all.length).toBeGreaterThan(900));

  it('writes counts as digits, not words', () => {
    expect(show(all.filter((s) => NUMBER_WORD.test(plain(s.text))))).toEqual([]);
  });

  it('spells out px, e.g., i.e., etc and the like', () => {
    expect(show(all.filter((s) => ABBREVIATION.test(plain(s.text))))).toEqual([]);
  });

  it('gives every link text a purpose of its own (not "click here", "more", "here")', () => {
    const links = all.filter((s) => /(^|\.)link$|Link$/.test(s.key));
    expect(links.length).toBeGreaterThan(8);
    expect(show(links.filter((s) => GENERIC_LINK.test(plain(s.text)) || words(s.text) === 0))).toEqual([]);
  });

  it('gives every heading text at least two words, except the one-word headings that were read and accepted', () => {
    const headings = all.filter((s) => /(^|\.)(title|h1|h|heading)(\.[a-z_]+)?$/.test(s.key) && !/^(title|meta)\./.test(s.key));
    expect(headings.length).toBeGreaterThan(40);
    const short = headings.filter((s) => words(s.text) === 1 && !ONE_WORD_HEADINGS.includes(plain(s.text)));
    expect(show(short)).toEqual([]);
  });
});

/** The committed original pages: the top-level HTML of each site (the engine copy, the runtime and the attestations are folders and are not read). */
const pages = ['hotel', 'taxi', 'steward'].flatMap((site) =>
  readdirSync(join(root, 'sites', site)).filter((f) => f.endsWith('.html')).map((f) => ({ site, file: f, html: readFileSync(join(root, 'sites', site, f), 'utf8').replace(/<(script|style)[\s\S]*?<\/\1>/gi, '') })),
);
const text = (html) => html.replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/&#39;/g, "'").replace(/\s+/g, ' ').trim();
const linksOf = (html) => [...html.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/gi)].map((m) => ({ href: /href="([^"]*)"/.exec(m[1])?.[1] ?? '', name: /aria-label="([^"]*)"/.exec(m[1])?.[1] ?? text(m[2]) }));
const headingsOf = (html) => [...html.matchAll(/<h[1-3]\b[^>]*>([\s\S]*?)<\/h[1-3]>/gi)].map((m) => text(m[1]));

describe('the original pages (committed HTML)', () => {
  it('reads the pages', () => expect(pages.length).toBeGreaterThanOrEqual(25));

  it('has no link without a name and none whose text is generic', () => {
    const bad = pages.flatMap(({ site, file, html }) => linksOf(html).filter((l) => l.name === '' || GENERIC_LINK.test(l.name)).map((l) => `${site}/${file}: "${l.name}" -> ${l.href}`));
    expect(bad).toEqual([]);
  });

  it('never gives one link text two different destinations on a page (2.4.4)', () => {
    const bad = pages.flatMap(({ site, file, html }) => {
      const byName = new Map();
      for (const l of linksOf(html)) byName.set(l.name, new Set([...(byName.get(l.name) ?? []), l.href]));
      return [...byName].filter(([, hrefs]) => hrefs.size > 1).map(([name, hrefs]) => `${site}/${file}: "${name}" -> ${[...hrefs].join(' and ')}`);
    });
    expect(bad).toEqual([]);
  });

  it('has headings of two words or more, except the one-word headings that were read and accepted', () => {
    const one = pages.flatMap(({ site, file, html }) => headingsOf(html).filter((h) => h.split(' ').length === 1 && !ONE_WORD_HEADINGS.includes(h)).map((h) => `${site}/${file}: ${h}`));
    expect(one).toEqual([]);
    const seen = new Set(pages.flatMap(({ html }) => headingsOf(html)));
    const copySeen = new Set(all.map((s) => plain(s.text)));
    // an accepted word that no page or copy file uses any more is a stale entry: remove it
    expect(ONE_WORD_HEADINGS.filter((h) => !seen.has(h) && !copySeen.has(h))).toEqual([]);
  });
});
