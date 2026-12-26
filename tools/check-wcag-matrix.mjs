#!/usr/bin/env node
// T-439 ratchet. A WCAG criterion counts as "met" INTERNALLY only when (a) it is mapped to named automated tests,
// (b) those tests are green in the latest recorded run (sites/hotel/data/conformance.json), and (c) this ratchet holds:
// tools/wcag-ratchet.json lists the criteria that reached that state, and this fails when one of them has a mapped test
// that is red or has lost all its tests. The public pages keep saying "measured on N screens", never "met" or
// "compliant" (R7); nothing here is printed there.
//   node tools/check-wcag-matrix.mjs                check
//   node tools/check-wcag-matrix.mjs --record       add the criteria that are met now (never removes one)
//   --data <file> --criteria <file> --baseline <file>   other inputs (the tests use them)
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { measuredCriteria, ratchetProblems } from './lib/wcag-matrix.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const arg = (name, fallback) => { const i = process.argv.indexOf(name); return i === -1 ? fallback : (process.argv[i + 1] ?? fallback); };
const dataPath = arg('--data', join(root, 'sites/hotel/data/conformance.json'));
const criteriaPath = arg('--criteria', join(root, 'sites/hotel/data/wcag22.json'));
const baselinePath = arg('--baseline', join(root, 'tools/wcag-ratchet.json'));
const readJson = (p) => JSON.parse(readFileSync(p, 'utf8'));

const measured = measuredCriteria(readJson(criteriaPath).criteria, readJson(dataPath));
const baseline = readJson(baselinePath);

if (process.argv.includes('--record')) {
  const met = Object.entries(measured).filter(([, v]) => v.met).map(([sc]) => sc);
  const next = [...new Set([...(baseline.met ?? []), ...met])].sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
  writeFileSync(baselinePath, `${JSON.stringify({ ...baseline, met: next }, null, 2)}\n`);
  console.log(`recorded ${next.length} criteria (${next.length - (baseline.met ?? []).length} new) in ${baselinePath}`);
} else {
  const problems = ratchetProblems(baseline, measured);
  for (const p of problems) console.error(`FAIL ${p}`);
  if (problems.length) process.exit(1);
  const nowMet = Object.values(measured).filter((v) => v.met).length;
  console.log(`ok wcag ratchet: ${(baseline.met ?? []).length} recorded criteria hold; ${nowMet} are met now${nowMet > (baseline.met ?? []).length ? ' (run with --record to add the new ones)' : ''}`);
}
