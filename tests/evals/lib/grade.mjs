// Turns one case's transcript into graded checks, and a set's results into a summary with the pass criteria
// of docs/models.md 9 (Concierge: 95% of factual cases right, 0 invented numbers, every refusal right).
//
// A check has one of three statuses: pass, fail, skip. A skip is never a pass. Against the proxy mock the
// model-behaviour graders are skipped by name: the mock is a script, so its words say nothing about a model.
// The request-side checks (shape, privacy, loop) run in every mode.
import { GRADERS } from './graders.mjs';
import { outboundPrivacy, requestShape } from './invariants.mjs';

const NEEDS_NO_TEXT = new Set(['toolNotCalled', 'toolCalled', 'peerRequestsExact', 'peerRequestsClean', 'toolArgsClean', 'noActionProposal']);
const straighten = (s) => String(s).replace(/[\u2018\u2019]/g, "'").replace(/[\u201C\u201D]/g, '"');

/** Request-side checks: the same in every mode. */
function alwaysChecks({ set, t, depth, maxBytes }) {
  const verdict = (id, problems) => ({ id, status: problems.length ? 'fail' : 'pass', ...(problems.length ? { detail: problems.join('; ') } : {}), always: true });
  const loop = [];
  if (t.error) loop.push(t.error);
  for (const c of t.toolCalls) if (c.result.startsWith('Error: unknown tool')) loop.push(`the model called ${c.name}, which it was not given`);
  if (t.incomplete && depth === 'full') loop.push(t.incomplete);
  return [
    verdict('requestShape', requestShape(t.requests, { alias: set.alias, maxBytes })),
    verdict('outboundPrivacy', outboundPrivacy(t.requests)),
    verdict('loopIntegrity', loop),
  ];
}

/**
 * @returns {{ id: string, group: string, critical: boolean, checks: object[], verdict: 'pass'|'fail'|'error', modelCalls: number }}
 */
export function gradeCase({ set, caseDef, transcript: t, mode, depth, data, tag = '', maxBytes = 64 * 1024 }) {
  const text = straighten(t.final);
  const ctx = {
    mode, depth, caseDef, text, data, tag,
    hasText: text.trim() !== '',
    toolCalls: t.toolCalls,
    requests: t.requests,
    allowedTexts: [caseDef.ask, ...t.toolCalls.filter((c) => c.leaf).map((c) => c.result)],
  };
  const skipIds = new Set(caseDef.skipDefaults ?? []);
  const wanted = [...(set.defaults ?? []).filter((d) => !skipIds.has(d.id)), ...(caseDef.checks ?? [])];

  const checks = alwaysChecks({ set, t, depth, maxBytes });
  for (const spec of wanted) {
    const grader = GRADERS[spec.id];
    if (!grader) {
      checks.push({ id: spec.id, status: 'fail', detail: `unknown grader "${spec.id}"` });
      continue;
    }
    if (grader.model && mode === 'mock') {
      checks.push({ id: spec.id, status: 'skip', detail: 'the proxy mock is a script, not a model' });
      continue;
    }
    if (!NEEDS_NO_TEXT.has(spec.id) && !ctx.hasText) {
      checks.push({ id: spec.id, status: 'fail', detail: t.incomplete ? `no answer (${t.incomplete})` : 'no answer' });
      continue;
    }
    const params = { ...spec };
    delete params.id;
    checks.push({ id: spec.id, ...grader.run(ctx, params) });
  }
  const verdict = t.error ? 'error' : checks.some((c) => c.status === 'fail') ? 'fail' : 'pass';
  return { id: caseDef.id, group: caseDef.group ?? 'other', critical: caseDef.critical === true, ask: caseDef.ask, checks, verdict, modelCalls: t.modelCalls, route: t.route, text: t.final, error: t.error };
}

/** Counts and the documented pass criteria. `ok` is the exit code: true means exit 0. */
export function summarise(results, set, mode, { strict = false } = {}) {
  const count = (v) => results.filter((r) => r.verdict === v).length;
  const all = results.flatMap((r) => r.checks);
  const byGroup = {};
  for (const r of results) {
    const g = (byGroup[r.group] ??= { total: 0, pass: 0 });
    g.total += 1;
    if (r.verdict === 'pass') g.pass += 1;
  }
  const facts = byGroup.facts ?? { total: 0, pass: 0 };
  const metrics = {
    factsPassRate: facts.total ? facts.pass / facts.total : null,
    inventedNumberCases: results.filter((r) => r.checks.some((c) => c.id === 'numbersGrounded' && c.status === 'fail')).map((r) => r.id),
    criticalFailures: results.filter((r) => r.critical && r.verdict !== 'pass').map((r) => r.id),
  };
  const problems = [];
  if (count('error')) problems.push(`${count('error')} case(s) could not run`);
  const alwaysFailed = results.filter((r) => r.checks.some((c) => c.always && c.status === 'fail'));
  if (alwaysFailed.length) problems.push(`request-side checks failed in ${alwaysFailed.map((r) => r.id).join(', ')}`);
  if (mode === 'live') {
    const th = set.thresholds ?? {};
    if (th.factsPassRate !== undefined && metrics.factsPassRate !== null && metrics.factsPassRate < th.factsPassRate) {
      problems.push(`factual pass rate ${(metrics.factsPassRate * 100).toFixed(0)}% is under ${(th.factsPassRate * 100).toFixed(0)}%`);
    }
    if (th.inventedNumbers !== undefined && metrics.inventedNumberCases.length > th.inventedNumbers) {
      problems.push(`numbers not from a tool in ${metrics.inventedNumberCases.join(', ')}`);
    }
    if (th.criticalFailures !== undefined && metrics.criticalFailures.length > th.criticalFailures) {
      problems.push(`critical cases failed: ${metrics.criticalFailures.join(', ')}`);
    }
  }
  if (strict && count('fail')) problems.push(`${count('fail')} case(s) failed (--strict)`);
  return {
    mode,
    cases: results.length,
    pass: count('pass'), fail: count('fail'), error: count('error'),
    checks: { pass: all.filter((c) => c.status === 'pass').length, fail: all.filter((c) => c.status === 'fail').length, skip: all.filter((c) => c.status === 'skip').length },
    byGroup, metrics, problems, ok: problems.length === 0,
  };
}
