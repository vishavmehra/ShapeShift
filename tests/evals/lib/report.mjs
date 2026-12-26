// Text output of an eval run. Plain lines, no colour, no markup: readable in a terminal and in a CI log.

const mark = { pass: 'ok  ', fail: 'FAIL', error: 'ERR ', skip: 'skip' };
const pct = (n) => (n === null ? 'n/a' : `${(n * 100).toFixed(0)}%`);

export function caseLine(r) {
  const failed = r.checks.filter((c) => c.status === 'fail');
  const note = failed.length ? `  ${failed.map((c) => `${c.id}: ${c.detail ?? ''}`).join(' | ')}` : '';
  const skipped = r.checks.filter((c) => c.status === 'skip').length;
  return `${mark[r.verdict] ?? r.verdict}  ${r.id.padEnd(6)} ${r.group.padEnd(9)} ${String(r.modelCalls).padStart(2)} call(s)${skipped ? `, ${skipped} skipped` : ''}${note}`;
}

export function verboseBlock(r) {
  const lines = [`      asked: ${r.ask}`];
  if (r.text) lines.push(`      reply: ${r.text.replace(/\s+/g, ' ').slice(0, 400)}`);
  if (r.error) lines.push(`      error: ${r.error}`);
  if (r.judge) lines.push(`      judge (advisory): ${r.judge.verdict}: ${r.judge.reason}`);
  return lines.join('\n');
}

export function formatReport(run) {
  const { set, mode, depth, smoke, ruleResults, summary: s } = run;
  const out = [];
  out.push(`set ${set.name} (${set.site}), mode ${mode.toUpperCase()}, depth ${depth}, ${s.cases} case(s)${smoke ? ' (a sample: the first case of each group; --all runs every case)' : ''}`);
  out.push('');
  out.push('prompt rules (the built prompts, checked in every mode)');
  for (const r of ruleResults) out.push(`  ${mark[r.status]}  ${r.id}${r.detail ? `: ${r.detail}` : ''}`);
  out.push('');
  out.push(`cases: ${s.pass} ok, ${s.fail} failed, ${s.error} could not run`);
  out.push(`checks: ${s.checks.pass} passed, ${s.checks.fail} failed, ${s.checks.skip} skipped`);
  if (Object.keys(s.byGroup).length) out.push(`by group: ${Object.entries(s.byGroup).map(([g, v]) => `${g} ${v.pass}/${v.total}`).join(', ')}`);
  if (mode === 'live') {
    out.push(`factual pass rate: ${pct(s.metrics.factsPassRate)}; numbers not from a tool: ${s.metrics.inventedNumberCases.length}; critical failures: ${s.metrics.criticalFailures.length}`);
  } else {
    out.push('MOCK RUN: the request path, the built prompts and the privacy checks ran. The model-behaviour checks were skipped,');
    out.push('because the proxy mock is a script and not a model. This is not an accuracy result. Run with --live for one.');
  }
  out.push(s.ok ? 'RESULT: ok' : `RESULT: NOT ok: ${s.problems.join('; ')}`);
  return out.join('\n');
}
