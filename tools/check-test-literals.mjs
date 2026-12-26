#!/usr/bin/env node
// R9 guard for TESTS (CLAUDE.md 4.2 "Never inline a magic number", testing.md 3.1 "constants from thresholds.ts, not literals"; gaps T-532, T-557).
// tools/check-thresholds.mjs watches the engine's own code; this watches the tests. A test that moves the clock or waits for "the hold to run out"
// must say so with the constant (HOLD_DURATION_MS, SLOW_NOTICE_MS ...), not with a number that happens to be the same today: when the threshold
// is tuned the literal silently tests the old value.
//   Found: a number literal of three digits or more, passed to clock.runFor / fastForward / tickAfter, vi.advanceTimersByTime(Async) or waitForTimeout, that
//   EQUALS the value of an exported number in packages/core/src/config/thresholds.ts. (A test's own timeout or poll interval is not a product number and is not flagged.)
// The same baseline also holds the other two conventions of testing.md 3.1 for unit tests (tools/lib/unit-conventions.mjs, read from the syntax tree): "no network"
// (a socket of the test's own, or fetch of an external URL) and "no timers without fake timers" (a real setTimeout wait of 10 ms or more, in a file that never installs fake timers).
// tools/test-literals-baseline.json lists what exists today, so the guard starts without a flood: the list only shrinks. A new hit fails; a listed
// hit that is gone also fails ("remove it"), so the baseline cannot rot.
//   node tools/check-test-literals.mjs [--root <repo folder>] [--write]      --write records today's hits as the baseline (a person reviews the diff)
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { collect, place, stripComments } from './lib/static-scan.mjs';
import { UNIT_TEST_FILE, conventionHits } from './lib/unit-conventions.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const rootArg = process.argv.indexOf('--root');
const root = resolve(rootArg === -1 ? join(here, '..') : (process.argv[rootArg + 1] ?? '.'));
const WRITE = process.argv.includes('--write');
const baselinePath = join(root, 'tools', 'test-literals-baseline.json');
const MIN_VALUE = 100; // below this a literal is a count or a small step, and coincides with too many names

const NUMBER = String.raw`\d[\d_]*`;
const CALLS = [
  { label: 'clock', re: new RegExp(String.raw`\.(runFor|fastForward|tickAfter|advanceTimersByTime(?:Async)?)\(\s*(${NUMBER})\s*\)`, 'g') },
  { label: 'wait', re: new RegExp(String.raw`(waitForTimeout)\(\s*(${NUMBER})\s*\)`, 'g') },
];

/** { value: [names] } of every `export const NAME = <plain number>;` in thresholds.ts. */
function thresholdValues(file) {
  const byValue = new Map();
  const re = new RegExp(String.raw`export const ([A-Z][A-Z0-9_]*)\s*(?::\s*number)?\s*=\s*(${NUMBER}(?:\.\d+)?)\s*(?:as const)?\s*;`, 'g');
  for (const m of readFileSync(file, 'utf8').matchAll(re)) {
    const value = Number(m[2].replaceAll('_', ''));
    if (value >= MIN_VALUE) byValue.set(value, [...(byValue.get(value) ?? []), m[1]]);
  }
  return byValue;
}

const HINTS = {
  literal: 'Use the constant from config/thresholds.ts.',
  sleep: 'Install fake timers (vi.useFakeTimers) and advance them (testing.md 3.1).',
  network: 'A unit test opens no socket: inject a fake (testing.md 3.1).',
};
const hintOf = (key) => (/ \| real-sleep /.test(key) ? HINTS.sleep : / \| network /.test(key) ? HINTS.network : HINTS.literal);

function scan(files, values) {
  // key -> { count, where: [line], names }. The key is the file and the call, not the names of the constants that share the value:
  // adding another threshold of the same value must not make an old baseline entry look gone.
  const hits = new Map();
  const record = (key, line, names = '') => {
    const entry = hits.get(key) ?? { count: 0, where: [], names };
    entry.count += 1;
    entry.where.push(`${line}`);
    hits.set(key, entry);
  };
  for (const file of files) {
    const text = stripComments(readFileSync(file, 'utf8'), file);
    const rel = relative(root, file).replaceAll('\\', '/');
    if (UNIT_TEST_FILE.test(file)) for (const h of conventionHits(text, file)) record(`${rel} | ${h.label}`, place(text, h.index).line);
    for (const { re } of CALLS) {
      for (const m of text.matchAll(re)) {
        const value = Number(m[2].replaceAll('_', ''));
        const names = values.get(value);
        if (names === undefined) continue;
        record(`${rel} | ${m[1]}(${m[2]})`, place(text, m.index).line, names.join(' or '));
      }
    }
  }
  return hits;
}

function main() {
  const thresholds = join(root, 'packages', 'core', 'src', 'config', 'thresholds.ts');
  if (!existsSync(thresholds)) {
    console.error(`FAIL ${thresholds}: not found`);
    return 2;
  }
  const values = thresholdValues(thresholds);
  if (values.size === 0) {
    console.error('FAIL thresholds.ts: no exported number found, the pattern is out of date');
    return 2;
  }
  const dirs = [join(root, 'tests'), ...['core', 'cli', 'proxy'].map((p) => join(root, 'packages', p, 'test')), join(root, 'tools', 'test'), join(root, 'deploy', 'test')].filter((d) => existsSync(d));
  const { files, problems } = collect(dirs, { exts: ['.ts', '.mjs'], skip: ['node_modules', 'fixture', '__transcripts__', '.cache', 'dist'] });
  if (problems.length > 0) {
    for (const p of problems) console.error(`FAIL ${p}`);
    return 2;
  }
  const hits = scan(files, values);
  if (WRITE) {
    mkdirSync(dirname(baselinePath), { recursive: true });
    const known = Object.fromEntries([...hits].sort(([a], [b]) => a.localeCompare(b)).map(([key, v]) => [key, v.count]));
    writeFileSync(baselinePath, `${JSON.stringify({ note: 'Test literals that equal a thresholds.ts value, real waits and sockets in unit tests, today (testing.md 3.1). The list only shrinks: use the constant, fake timers or a fake, then run --write.', known }, null, 2)}\n`);
    console.log(`wrote ${relative(root, baselinePath)}: ${hits.size} entries over ${files.length} files`);
    return 0;
  }
  let baseline;
  try {
    baseline = JSON.parse(readFileSync(baselinePath, 'utf8')).known ?? {};
  } catch {
    console.error(`FAIL ${relative(root, baselinePath)}: missing or not JSON (run with --write once, and review it)`);
    return 2;
  }
  let failed = 0;
  for (const [key, v] of hits) {
    if ((baseline[key] ?? 0) < v.count) {
      failed += 1;
      console.error(`FAIL ${key}${v.names ? ` = ${v.names}` : ''}: ${v.count} use(s), baseline ${baseline[key] ?? 0} (lines ${v.where.join(', ')}). ${hintOf(key)}`);
    }
  }
  for (const [key, count] of Object.entries(baseline)) {
    if ((hits.get(key)?.count ?? 0) < count) {
      failed += 1;
      console.error(`FAIL ${key}: listed ${count} time(s) in the baseline but fewer found. Good: remove or lower it (--write).`);
    }
  }
  console.log(`${failed === 0 ? 'ok' : 'FAIL'}: ${files.length} test files, ${hits.size} hit(s): literals that equal a threshold, real waits, sockets (${Object.keys(baseline).length} in the baseline)`);
  return failed === 0 ? 0 : 1;
}

process.exit(main());
