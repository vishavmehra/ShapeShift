#!/usr/bin/env node
// R9 guard (CLAUDE.md 4.2: "Never inline a magic number"; gaps T-532, T-557): numbers that can be tuned live in
// packages/core/src/config/thresholds.ts. This finds the two ways a tunable number slips into engine code:
//   - a named constant with a tunable name (…_MS, _PX, _CHARS, _MAX, _MIN, _LIMIT, _THRESHOLD, _TIMEOUT, _DELAY, _BUDGET,
//     _RATIO, _COUNT, _SECONDS) set to a plain number, declared outside config/thresholds.ts
//   - setTimeout / setInterval with a number literal of two digits or more as the delay
// tools/thresholds-baseline.json lists what exists today. `fixed` entries are not tunable (a protocol size, a unit
// conversion), each with its reason. `owed` entries are tunables that should move to thresholds.ts: the list only
// shrinks. A new hit fails; a listed entry that is gone also fails ("remove it"), so the baseline cannot rot.
//   node tools/check-thresholds.mjs [--root <repo folder>]
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { collect, place, stripComments } from './lib/static-scan.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const rootArg = process.argv.indexOf('--root');
const root = resolve(rootArg === -1 ? join(here, '..') : (process.argv[rootArg + 1] ?? '.'));
const baselineArg = process.argv.indexOf('--baseline');
const baselinePath = baselineArg === -1 ? join(here, 'thresholds-baseline.json') : resolve(process.argv[baselineArg + 1] ?? '');

const TUNABLE = '(?:[A-Z][A-Z0-9]*_)+(?:MS|PX|CHARS|MAX|MIN|LIMIT|THRESHOLD|TIMEOUT|DELAY|BUDGET|RATIO|COUNT|SECONDS)';
const NUMBER = String.raw`-?\d[\d_]*(?:\.\d+)?`;
const CONST_RULE = { label: 'const', re: new RegExp(String.raw`(?<![\w$])const\s+(${TUNABLE})(?:\s*:\s*[^=;]+)?\s*=\s*(${NUMBER}(?:\s*[*+\-/]\s*${NUMBER})*)\s*(?:as const)?\s*;`, 'g') };
const TIMER = /(?<![\w$])(setTimeout|setInterval)\s*\(/g;

/** Every setTimeout / setInterval call in `text` whose last argument is a number literal of two digits or more: [{ name, delay, index }]. */
function literalTimers(text) {
  const out = [];
  for (const m of text.matchAll(TIMER)) {
    // Walk to the matching ")" and keep the text after the last comma at the top level. ponytail: a bracket inside a
    // string literal in the callback can fool it; the next step up is the TypeScript parser, which this scan already loads.
    let depth = 1;
    let lastComma = -1;
    let i = m.index + m[0].length;
    for (; i < text.length && depth > 0; i += 1) {
      const c = text[i];
      if ('([{'.includes(c)) depth += 1;
      else if (')]}'.includes(c)) depth -= 1;
      else if (c === ',' && depth === 1) lastComma = i;
    }
    const delay = lastComma === -1 ? '' : text.slice(lastComma + 1, i - 1).trim();
    if (/^\d[\d_]+$/.test(delay)) out.push({ name: `${m[1]}(${delay})`, index: m.index });
  }
  return out;
}

const read = (file) => {
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    console.error(`FAIL ${file}: cannot read the baseline (missing or not JSON)`);
    return null;
  }
};

function main() {
  const baseline = read(baselinePath);
  if (baseline === null) return 1;
  const listed = new Set([...Object.keys(baseline.fixed ?? {}), ...Object.keys(baseline.owed ?? {})]);
  const src = join(root, 'packages/core/src');
  const { files, problems } = collect([src], { exts: ['.ts'], skip: ['node_modules', 'dist'] });
  for (const p of problems) console.error(`FAIL ${p}`);
  const seen = new Set();
  let bad = problems.length;
  for (const file of files) {
    const rel = relative(root, file).replaceAll('\\', '/');
    if (rel === 'packages/core/src/config/thresholds.ts' || rel.endsWith('.d.ts')) continue;
    const text = stripComments(readFileSync(file, 'utf8'), file);
    const hits = [
      ...[...text.matchAll(CONST_RULE.re)].map((m) => ({ name: m[1], index: m.index, what: `${m[1]} is a tunable number outside config/thresholds.ts` })),
      ...literalTimers(text).map((h) => ({ ...h, what: `${h.name.split('(')[0]} with a literal delay` })),
    ];
    for (const { name, index, what } of hits) {
      const key = `${rel}:${name}`;
      seen.add(key);
      if (listed.has(key)) continue;
      bad += 1;
      console.error(`FAIL ${rel}:${place(text, index).line}: ${what} (R9: put it in thresholds.ts and in docs/config-and-thresholds.md)`);
    }
  }
  for (const key of listed) {
    if (seen.has(key)) continue;
    bad += 1;
    console.error(`FAIL tools/thresholds-baseline.json: "${key}" is no longer in the code; remove the entry (the list only shrinks)`);
  }
  if (bad === 0) console.log(`ok   ${files.length} file(s): no new tunable number outside config/thresholds.ts (${Object.keys(baseline.owed ?? {}).length} owed, ${Object.keys(baseline.fixed ?? {}).length} fixed, R9)`);
  return bad === 0 ? 0 : 1;
}

process.exitCode = main();
