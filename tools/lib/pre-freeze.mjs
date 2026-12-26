// The pre-freeze performance checklist (docs/performance.md 9P, gap T-399), answered from the files the suites leave behind:
// .cache/conformance/perf.json (tests/perf results, each with the status its own spec judged against thresholds.ts) and
// final-pass-summary.json (tools/final-pass.mjs). This file holds no budget: a number lives in thresholds.ts and in the spec that reads it.
// A row is `met`, `not-met` (a result says fail, or a result is missing), `not-measured` (nothing has run that answers it) or
// `needs-person` (only a person with a device or a CI log can answer it). Never "pass" by silence.

const PF_LOGGED = Array.from({ length: 10 }, (_, i) => `PF-${String(i + 1).padStart(2, '0')}`);

/** The perf results as a map by id, from either shape the results file has had (an array, or an object keyed by id). */
export function resultsById(perf) {
  const list = Array.isArray(perf?.results) ? perf.results : Object.values(perf?.results ?? {});
  return new Map(list.filter((r) => typeof r?.id === 'string').map((r) => [r.id, r]));
}

const stepOf = (summary, pattern) => (summary?.results ?? []).find((r) => pattern.test(r.id));

/** One row from a single perf result: its own status decides. */
function fromResult(item, results, id, hint) {
  const r = results.get(id);
  if (r === undefined) return { item, status: 'not-measured', evidence: `${id} has no result in perf.json${hint ? `: ${hint}` : ''}` };
  if (r.status === 'pass') return { item, status: 'met', evidence: `${id} pass` };
  if (r.status === 'fail') return { item, status: 'not-met', evidence: `${id} fail${r.p95 === undefined ? '' : ` (p95 ${r.p95} ${r.unit ?? ''})`.trimEnd()}` };
  return { item, status: 'not-measured', evidence: `${id} is ${r.status}` };
}

/** The eight rows of 9P, in the document's order. */
export function preFreeze({ perf, summary }) {
  const results = resultsById(perf);
  const rows = [];

  const missing = PF_LOGGED.filter((id) => !results.has(id) || results.get(id).status === 'not-run');
  rows.push({
    item: 'PF-01 to PF-10 run and logged in 9.3',
    status: perf === null ? 'not-measured' : missing.length === 0 ? 'met' : 'not-met',
    evidence: perf === null ? 'no perf.json: run the perf suite' : missing.length === 0 ? 'all ten have a result' : `no result, or not run: ${missing.join(', ')}`,
  });
  rows.push(fromResult('Bundle at most the gzip budget', results, 'PF-10'));
  rows.push(fromResult('No long task above the budget during a full booking (throttled)', results, 'PF-13'));
  rows.push(fromResult('CLS at most the budget on hotel pages', results, 'PF-23-cls', 'the whole booking is measured in one mode'));
  rows.push({ item: 'Voice and head unload frees memory (heap snapshot)', status: 'needs-person', evidence: 'a DevTools heap snapshot before and after, on a real page (scratchpad/integration/b9/manual-test-log.txt)' });

  const voice = stepOf(summary, /^voice-/);
  const lazy = results.get('PF-11');
  const progress = voice === undefined ? 'not-measured' : voice.code === 0 ? 'met' : 'not-met';
  const download = lazy === undefined ? 'not-measured' : lazy.status === 'pass' ? 'met' : 'not-met';
  rows.push({
    item: 'Model downloads show size and progress before starting, and nothing downloads before opt-in',
    status: [progress, download].includes('not-met') ? 'not-met' : [progress, download].every((s) => s === 'met') ? 'met' : 'not-measured',
    evidence: `voice suite (offer, size, progress): ${progress}; PF-11 (no model bytes before opt-in): ${download}`,
  });

  rows.push({ item: 'Build search finishes in the CI time budget', status: 'needs-person', evidence: 'read the CI run of the build-search job (node tools/ci-status.mjs); no duration is recorded here' });
  rows.push({ item: 'Production spot-check on a real mid Android phone', status: 'needs-person', evidence: 'a person with the phone (scratchpad/integration/b9/user-run-sheet.txt)' });
  return rows;
}

/** The checklist as lines for a terminal or a file. */
export function formatRows(rows) {
  const tag = { met: 'met         ', 'not-met': 'NOT MET     ', 'not-measured': 'not measured', 'needs-person': 'needs person' };
  const counts = Object.fromEntries(Object.keys(tag).map((k) => [k, rows.filter((r) => r.status === k).length]));
  return [
    `PRE-FREEZE CHECKLIST (performance.md 9P): ${counts.met} met, ${counts['not-met']} not met, ${counts['not-measured']} not measured, ${counts['needs-person']} need a person`,
    ...rows.map((r) => `${tag[r.status]}  ${r.item}  [${r.evidence}]`),
  ];
}
