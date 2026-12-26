#!/usr/bin/env node
// npm run pre-freeze: the pre-freeze performance checklist (docs/performance.md 9P, gap T-399) answered from what the suites left in
// .cache/conformance. Prints the rows and writes .cache/conformance/pre-freeze.txt. Exit 0 always, so a final pass can run it;
// with --strict it exits 1 while any row is not met or not measured (a row that needs a person does not fail it).
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { formatRows, preFreeze } from './lib/pre-freeze.mjs';

const dir = join(fileURLToPath(new URL('..', import.meta.url)), '.cache', 'conformance');
const read = (name) => {
  try {
    return JSON.parse(readFileSync(join(dir, name), 'utf8'));
  } catch {
    return null;
  }
};
const rows = preFreeze({ perf: read('perf.json'), summary: read('final-pass-summary.json') });
const lines = formatRows(rows);
console.log(lines.join('\n'));
mkdirSync(dir, { recursive: true });
writeFileSync(join(dir, 'pre-freeze.txt'), `${lines.join('\n')}\n`);
process.exit(process.argv.includes('--strict') && rows.some((r) => r.status === 'not-met' || r.status === 'not-measured') ? 1 : 0);
