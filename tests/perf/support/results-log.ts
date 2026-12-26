/**
 * The performance.md §9.3 results-log row, made from `.cache/conformance/perf.json` (gap T-363). Nothing here measures anything and no number is
 * typed in: every figure printed is one of the entry's own fields, and an entry that is missing or was not run says so in words. The commit the
 * build came from is left as a marker for the lead to fill, because a test run cannot know it. Paste the output into the §9.3 table (docs-keeper).
 */
export interface PerfEntry {
  id: string;
  status: 'pass' | 'fail' | 'not-run' | 'info';
  unit?: 'ms' | 'bytes' | 'count';
  p95?: number;
  max?: number;
  budgetMs?: number;
  budgetBytes?: number;
  budgetCount?: number;
  throttle?: number;
  hostBusyPercent?: number;
  noisyHost?: boolean;
  measuredAt?: string;
}

/** The columns of the §9.3 table, in order. */
export const LOG_COLUMNS = ['PF-01', 'PF-02', 'PF-03', 'PF-04', 'PF-05', 'PF-07', 'PF-08', 'PF-09', 'PF-10'] as const;
export const COMMIT_MARKER = '<commit: the lead fills this in>';

const num = (x: number): string => x.toLocaleString('en-US');

/** One table cell: the figure, its budget, the verdict, and "busy host" when the machine was too loaded for the figure to be a measurement. */
export function cell(r: PerfEntry | undefined): string {
  if (r === undefined) return 'no result';
  if (r.status === 'not-run') return 'not run';
  const value = r.p95 ?? r.max;
  const unit = r.unit === 'ms' ? ' ms' : r.unit === 'bytes' ? ' B' : '';
  const budget = r.budgetMs ?? r.budgetBytes ?? r.budgetCount;
  const figure = value === undefined ? '' : `${r.p95 === undefined ? 'max' : 'p95'} ${num(value)}${unit}${budget === undefined ? '' : ` (${num(budget)})`} `;
  return `${figure}${r.status}${r.noisyHost === true ? ' [busy host]' : ''}`;
}

/** The row, then one "Also" line for every other result in the file. `entries` is perf.json's `results` object. */
export function logRow(entries: Readonly<Record<string, PerfEntry>>): { row: string; also: string[] } {
  const first = entries['PF-01'];
  const dates = Object.values(entries).flatMap((e) => (e.measuredAt === undefined ? [] : [e.measuredAt.slice(0, 10)]));
  const date = dates.length === 0 ? 'no date' : [...dates].sort().at(-1) ?? 'no date';
  const build = `${COMMIT_MARKER}, Chromium, ${first?.throttle === undefined ? 'unknown' : `${first.throttle}x`} CPU throttle, host ${first?.hostBusyPercent === undefined ? 'unknown' : `${first.hostBusyPercent}%`} busy`;
  const row = `| ${date} | ${build} | ${LOG_COLUMNS.map((id) => cell(entries[id])).join(' | ')} |`;
  const also = Object.keys(entries)
    .filter((id) => !(LOG_COLUMNS as readonly string[]).includes(id))
    .sort()
    .map((id) => `${id}: ${cell(entries[id])}`);
  return { row, also };
}
