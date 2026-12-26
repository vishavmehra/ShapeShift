#!/usr/bin/env node
// Readability report for the English copy tables (docs/content.md 11B, gap T-531). REPORT ONLY: it always exits 0 unless a table cannot be
// read, because a short legal term can score badly and still be right. Hindi has no reliable automated score (a reviewer judges it).
//   standard copy   Flesch reading ease >= 60 over the whole table
//   plain copy      >= 70 over the whole table, and no sentence over 15 words   (a key with a "plain" part: step.dates.title.plain)
//   node tools/text-readability.mjs [--strict] [--root <repo folder>]       --strict exits 1 when a table is under a target
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { listSites } from './lib/sites.mjs';
import { flesch, longestSentence, stripPlaceholders } from './lib/readability.mjs';

const STANDARD_MIN = 60;
const PLAIN_MIN = 70;
const PLAIN_SENTENCE_MAX = 15;
const WORST = 3;
const here = dirname(fileURLToPath(import.meta.url));
const rootArg = process.argv.indexOf('--root');
const root = resolve(rootArg === -1 ? join(here, '..') : (process.argv[rootArg + 1] ?? '.'));
const strict = process.argv.includes('--strict');

function entriesOf(file) {
  const table = JSON.parse(readFileSync(file, 'utf8'));
  return Object.entries(table)
    .filter(([key, value]) => key !== 'meta' && typeof value?.text === 'string')
    .map(([key, value]) => ({ key, text: stripPlaceholders(value.text), plain: key.split('.').includes('plain') }));
}

function report(file) {
  const rows = entriesOf(file);
  const name = relative(root, file).replace(/\\/g, '/');
  let under = 0;
  for (const [tier, min, plain] of [['standard', STANDARD_MIN, false], ['plain', PLAIN_MIN, true]]) {
    const own = rows.filter((r) => r.plain === plain);
    const score = flesch(own.map((r) => r.text).join('\n'));
    if (score === null) continue;
    const low = score < min;
    under += low ? 1 : 0;
    console.log(`${low ? 'LOW ' : 'ok  '} ${name} ${tier}: ${score.toFixed(1)} over ${own.length} string(s), target ${min} or more`);
    const worst = own.map((r) => ({ ...r, score: flesch(r.text) })).filter((r) => r.score !== null && r.text.split(/\s+/).length >= 6).sort((a, b) => a.score - b.score).slice(0, WORST);
    for (const w of worst) console.log(`       hardest: ${w.key} ${w.score.toFixed(0)}`);
    if (plain) {
      const long = own.filter((r) => longestSentence(r.text) > PLAIN_SENTENCE_MAX);
      under += long.length > 0 ? 1 : 0;
      console.log(`${long.length > 0 ? 'LOW ' : 'ok  '} ${name} plain sentences: ${long.length} over ${PLAIN_SENTENCE_MAX} words${long.length > 0 ? ` (${long.map((r) => r.key).slice(0, 5).join(', ')})` : ''}`);
    }
  }
  return under;
}

const sitesDir = join(root, 'sites');
const tables = [join(root, 'packages/core/src/copy/en.json'), ...(existsSync(sitesDir) ? listSites(sitesDir).map((s) => join(sitesDir, s, 'copy/en.json')) : [])].filter((f) => existsSync(f));
if (tables.length === 0) {
  console.error('FAIL no English copy table found, so nothing was scored (wrong --root?)');
  process.exit(1);
}
const under = tables.reduce((n, file) => n + report(file), 0);
console.log(`text-readability: ${tables.length} table(s), ${under} target(s) missed (a guide, not a gate: docs/content.md 11B)`);
process.exitCode = strict && under > 0 ? 1 : 0;
