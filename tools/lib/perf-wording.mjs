// Performance claims are limited to measured wording (docs/performance.md 9M, gap T-360): a public sentence may say "fast", "instant",
// "real-time" and the like only with a measured figure beside it ("400 ms at the 95th percentile", "measured"). Anything else is a claim
// nobody measured, and it fails. Reads README.md, each site's pages and copy tables, and the engine's English copy table; a hit names
// the file and the sentence's first words, never a value (R13). It reads only what a visitor can read: tags and keys are not text.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { listSites } from './sites.mjs';

/** Speed words. A compound ("fast-uri", a package name) is not one: the lookarounds skip a hyphen or a word character beside it. */
export const SPEED_WORD = /(?<![\w-])(fast|faster|fastest|instant|instantly|instantaneous|lightning|blazing|blazingly|snappy|speedy|real-time|realtime|lag-free|no lag|zero latency|low latency)(?![\w-])/i;

/** A figure with a unit, or a word that says it was measured: what makes a speed word a report instead of a boast. */
export const MEASURED = /\d[\d.,]*\s?(?:ms|milliseconds?|s|sec|seconds?|kb|kib|mb|fps|%|x)(?![\w])|\bmeasured\b|\bp95\b|\b95th percentile\b/i;

/**
 * Sentences that carry a speed word without a figure and are right anyway, by substring. Each says why, so a reviewer can judge it.
 * Adding one is a decision: it is a claim about speed that nothing measures.
 */
export const ALLOWED = [
  { phrase: 'make its service faster', why: "a provider's own words about what it does with what it receives, quoted in the privacy notice" },
];

/** The visible text of an HTML file: scripts, styles and tags out, the few entities a page here uses decoded. */
export function htmlText(html) {
  return html
    .replace(/<(script|style)[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, '&')
    .replace(/&nbsp;/g, ' ')
    .replace(/\s+/g, ' ');
}

/** Every `text` value of a copy table (keys and `meta` are not shown to a visitor). */
export function copyTexts(json) {
  const table = JSON.parse(json);
  return Object.entries(table)
    .filter(([key, value]) => key !== 'meta' && typeof value?.text === 'string')
    .map(([, value]) => value.text);
}

const sentencesOf = (text) => text.split(/(?<=[.!?])\s+|\n+/).map((s) => s.trim()).filter(Boolean);

/** The sentences of one text that name speed with no measured figure and are not allowed. */
export function unmeasured(text) {
  return sentencesOf(text).filter((s) => SPEED_WORD.test(s) && !MEASURED.test(s) && !ALLOWED.some((a) => s.includes(a.phrase)));
}

/** The files that carry public wording under `root`: README.md, each site's pages and copy tables, the engine's English table. */
export function publicFiles(root) {
  const files = [];
  if (existsSync(join(root, 'README.md'))) files.push({ rel: 'README.md', kind: 'text' });
  for (const site of listSites(join(root, 'sites'))) {
    const dir = join(root, 'sites', site);
    for (const f of readdirSync(dir)) if (f.endsWith('.html') && f !== 'licenses.html') files.push({ rel: `sites/${site}/${f}`, kind: 'html' });
    const copy = join(dir, 'copy');
    if (existsSync(copy)) for (const f of readdirSync(copy)) if (f.endsWith('.json')) files.push({ rel: `sites/${site}/copy/${f}`, kind: 'copy' });
  }
  if (existsSync(join(root, 'packages/core/src/copy/en.json'))) files.push({ rel: 'packages/core/src/copy/en.json', kind: 'copy' });
  return files;
}

/** Every unmeasured speed sentence in the public files under `root`: `{ file, start }` where `start` is the sentence's first words. */
export function perfWording(root) {
  const found = [];
  for (const { rel, kind } of publicFiles(root)) {
    const raw = readFileSync(join(root, rel), 'utf8');
    const texts = kind === 'copy' ? copyTexts(raw) : [kind === 'html' ? htmlText(raw) : raw];
    for (const text of texts) for (const s of unmeasured(text)) found.push({ file: rel, start: s.split(/\s+/).slice(0, 8).join(' ') });
  }
  return found;
}
