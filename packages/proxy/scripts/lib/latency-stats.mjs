// Pure helpers for scripts/measure-latency.mjs (unit-tested in test/latency-stats.test.ts). No I/O, no text from any prompt or answer.

// Nearest-rank percentile of an ascending list: the smallest value with at least p percent of the list at or below it.
export function percentile(sorted, p) {
  if (sorted.length === 0) return null;
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1))];
}

const asc = (values) => [...values].sort((a, b) => a - b);

// { n, p50, p95, max } in the unit of the input, or null for no samples. With fewer than 20 samples the p95 IS the maximum
// (nearest rank), so a caller must print n next to it.
export function summarise(values) {
  const s = asc(values);
  if (s.length === 0) return null;
  return { n: s.length, p50: percentile(s, 50), p95: percentile(s, 95), max: s[s.length - 1] };
}

// Prompt size against the documented range [lo, hi] (models.md §3.1): how many of the calls were inside it.
export function budgetVerdict(tokensIn, [lo, hi]) {
  const s = asc(tokensIn);
  if (s.length === 0) return null;
  return { n: s.length, min: s[0], median: percentile(s, 50), max: s[s.length - 1], inside: s.filter((t) => t >= lo && t <= hi).length };
}

const ms = (v) => (v === null ? 'not measured' : `${Math.round(v)} ms`);

// One row for the table in models.md section 9D: first token p50, first token p95, full answer p95, date.
export function tableRow(label, firstToken, full, date) {
  const f = summarise(firstToken);
  const d = summarise(full);
  const n = f ? ` (n=${f.n}${f.n < 20 ? ', so p95 is the maximum' : ''})` : '';
  return `| ${label} | ${ms(f?.p50 ?? null)}${n} | ${ms(f?.p95 ?? null)} | ${ms(d?.p95 ?? null)} | ${date} |`;
}
