#!/usr/bin/env node
// The review gate for copy tables (docs/content.md section 11 and the table before it, step 6: "Build fails if any key
// lacks review metadata in production"; gap T-449). Every copy table carries `meta.reviewedBy` and `meta.reviewedOn`
// (api-contracts.md); a table a person has not read says `"reviewedBy": "pending"` and has no `reviewedOn`.
//   node tools/check-release.mjs [--root <repo folder>]             development: report, never fail on pending
//   node tools/check-release.mjs --release [--root <repo folder>]   release: fail on any table not reviewed
// A table counts as reviewed when `reviewedBy` is a name (not blank, not "pending") and `reviewedOn` is a real date.
// A file with no `meta` is not a copy table (the public-page source tables are plain key lists) and is skipped.
// In both modes: a file that is not JSON, and "pending" with a review date, are errors. Prints the path and the state,
// never the reviewer's name.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { listSites } from './lib/sites.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const rootArg = process.argv.indexOf('--root');
const root = resolve(rootArg === -1 ? join(here, '..') : (process.argv[rootArg + 1] ?? '.'));
const release = process.argv.includes('--release');

const isDate = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && new Date(`${s}T00:00:00Z`).toISOString().startsWith(s);

/** The review state of one `meta` object. */
function reviewState(meta) {
  const by = typeof meta.reviewedBy === 'string' ? meta.reviewedBy.trim() : '';
  const on = meta.reviewedOn;
  if (by === '') return on === undefined ? 'missing' : 'inconsistent';
  if (by.toLowerCase() === 'pending') return on === undefined ? 'pending' : 'inconsistent';
  return isDate(on) ? 'reviewed' : 'no-date';
}

const WHY = {
  missing: 'has no reviewedBy',
  pending: 'is still "pending": a person who reads the language has not reviewed it (content.md section 11)',
  'no-date': 'names a reviewer but has no valid reviewedOn date (YYYY-MM-DD)',
  inconsistent: 'has a reviewedOn date without a reviewer, or with "pending" (the date is omitted until a review happened)',
};

function tableFiles() {
  const dirs = [join(root, 'packages/core/src/copy')];
  const sites = join(root, 'sites');
  for (const name of listSites(sites)) dirs.push(join(sites, name, 'copy'));
  const files = [];
  for (const dir of dirs) {
    if (!existsSync(dir)) continue;
    for (const entry of readdirSync(dir, { withFileTypes: true })) if (entry.isFile() && entry.name.endsWith('.json')) files.push(join(dir, entry.name));
  }
  return files;
}

function main() {
  const files = tableFiles();
  if (files.length === 0) {
    console.error('FAIL no copy tables found (packages/core/src/copy, sites/*/copy): wrong --root?');
    return 1;
  }
  const count = { reviewed: 0, pending: 0, missing: 0, 'no-date': 0, inconsistent: 0 };
  let skipped = 0;
  let errors = 0;
  const open = [];
  for (const file of files) {
    const rel = relative(root, file).replaceAll('\\', '/');
    let json;
    try {
      json = JSON.parse(readFileSync(file, 'utf8'));
    } catch {
      console.error(`FAIL ${rel}: not valid JSON`);
      errors += 1;
      continue;
    }
    const meta = json !== null && typeof json === 'object' ? json.meta : undefined;
    if (meta === undefined || meta === null || typeof meta !== 'object') {
      skipped += 1;
      continue;
    }
    const state = reviewState(meta);
    count[state] += 1;
    if (state === 'inconsistent') {
      console.error(`FAIL ${rel}: ${WHY[state]}`);
      errors += 1;
    } else if (state !== 'reviewed') open.push({ rel, state });
  }
  const tables = files.length - skipped;
  if (tables === 0) {
    console.error('FAIL no copy table with a meta object was found, so no review state could be read');
    errors += 1;
  }
  if (release) {
    for (const { rel, state } of open) console.error(`FAIL ${rel}: ${WHY[state]}`);
    errors += open.length;
    if (errors === 0) console.log(`ok   ${tables} copy table(s) reviewed (release gate)`);
    else console.error(`     ${count.reviewed} of ${tables} copy table(s) reviewed; a release needs all of them`);
  } else if (errors === 0) {
    console.log(`ok   ${tables} copy table(s): ${count.reviewed} reviewed, ${count.pending} pending, ${count.missing} without reviewedBy, ${count['no-date']} without a date (a release, --release, needs all reviewed)`);
  }
  return errors === 0 ? 0 : 1;
}

process.exitCode = main();
