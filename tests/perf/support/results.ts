/**
 * Percentiles and the results files. p95 is nearest-rank, the way performance.md §9N takes it:
 * sorted[ceil(0.95 n) - 1]. Every file under test-results/perf/ holds numbers, ids and dates only (R6): no
 * screen text, no field value. summary.json is the one /conformance reads; the runs are serial, so a plain
 * read-merge-write needs no lock.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { cpus, platform } from 'node:os';
import { fileURLToPath } from 'node:url';

/**
 * How busy the whole machine was while a result was measured: the share of CPU time spent not idle, over the time since the
 * previous result was written (or since this file loaded, for the first). A timing taken next to other heavy jobs is inflated;
 * the number says so instead of leaving it to be guessed. A test choice, not a product number.
 */
export const NOISY_HOST_PERCENT = 50;
const busyTimes = (): { busy: number; total: number } => {
  let busy = 0;
  let total = 0;
  for (const { times } of cpus()) {
    const all = times.user + times.nice + times.sys + times.idle + times.irq;
    total += all;
    busy += all - times.idle;
  }
  return { busy, total };
};
let sampled = busyTimes();
let lastBusy = 0;
/** A window shorter than this (per CPU, ms) is the same measurement as the previous result: results written together share one number. */
const SAMPLE_MIN_MS = 5_000;
function hostBusyPercent(): number {
  const now = busyTimes();
  if (now.total - sampled.total < SAMPLE_MIN_MS * cpus().length) return lastBusy;
  lastBusy = Math.round(((now.busy - sampled.busy) / (now.total - sampled.total)) * 100);
  sampled = now;
  return lastBusy;
}

export const percentile = (values: readonly number[], p: number): number => {
  if (values.length === 0) throw new Error('percentile of no samples');
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil(p * sorted.length) - 1))] as number;
};
export const p95 = (values: readonly number[]): number => percentile(values, 0.95);
export const round1 = (n: number): number => Math.round(n * 10) / 10;

/** 'info': a measurement with no budget to judge it by (it prices a choice). */
export type Status = 'pass' | 'fail' | 'not-run' | 'info';
export interface PfResult {
  id: string;
  title: string;
  /** What the budget is, as docs/performance.md §9.2 words it. */
  budget: string;
  budgetMs?: number;
  unit: 'ms' | 'bytes' | 'count';
  status: Status;
  /** Why it did not run, or what was measured instead of the doc's wording. */
  note?: string;
  n?: number;
  p95?: number;
  max?: number;
  samples?: number[];
  [extra: string]: unknown;
}

const DIR = fileURLToPath(new URL('../../../test-results/perf/', import.meta.url));
/** The one file tools/build-conformance.mjs reads for performance (the other reports live beside it): every result in full, numbers only. */
const CONFORMANCE_DIR = fileURLToPath(new URL('../../../.cache/conformance/', import.meta.url));

/** Write test-results/perf/<id>.json and merge the result into summary.json. */
export function writeResult(result: PfResult): void {
  mkdirSync(DIR, { recursive: true });
  const hostBusy = hostBusyPercent();
  const noisy = hostBusy > NOISY_HOST_PERCENT;
  // a result may say it was timed at another throttle
  const stamped = {
    throttle: 4, engine: 'chromium', ...result, hostBusyPercent: hostBusy, noisyHost: noisy, measuredAt: new Date().toISOString(),
    ...(noisy ? { note: `${result.note ?? ''} MEASURED ON A BUSY MACHINE (${hostBusy}% of CPU in use): timings are inflated, read them as an upper bound.`.trim() } : {}),
  };
  writeFileSync(`${DIR}${result.id.toLowerCase()}.json`, `${JSON.stringify(stamped, null, 2)}\n`);
  let all: Record<string, unknown> = {};
  try {
    all = JSON.parse(readFileSync(`${DIR}summary.json`, 'utf8')) as Record<string, unknown>;
  } catch {
    /* first result of the run */
  }
  all[result.id] = { id: result.id, title: result.title, budget: result.budget, status: result.status, p95: result.p95, max: result.max, n: result.n, unit: result.unit, note: stamped.note, hostBusyPercent: hostBusy, measuredAt: stamped.measuredAt };
  writeFileSync(`${DIR}summary.json`, `${JSON.stringify(all, null, 2)}\n`);
  mkdirSync(CONFORMANCE_DIR, { recursive: true });
  let report: { results?: Record<string, unknown> } = {};
  try {
    report = JSON.parse(readFileSync(`${CONFORMANCE_DIR}perf.json`, 'utf8')) as typeof report;
  } catch {
    /* first result of the run */
  }
  const out = { schema: 1, suite: 'perf', engine: 'chromium', host: { platform: platform(), cpus: cpus().length }, results: { ...report.results, [result.id]: stamped } };
  writeFileSync(`${CONFORMANCE_DIR}perf.json`, `${JSON.stringify(out, null, 2)}\n`);
}
