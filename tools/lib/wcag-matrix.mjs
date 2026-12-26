// The WCAG 2.2 level A and AA table on /conformance. Every status is read from recorded data, never typed in:
//   - "Partly measured" only when an axe-core rule for the criterion exists and a recorded run covers it (axe.json),
//     or for 1.4.10 when the 320 px reflow runs are recorded;
//   - "Not applicable" only when the criteria file gives a reason;
//   - everything else is "Not measured". No criterion is ever marked as met on a page (R7); measuredCriteria() below is
//     the internal ratchet (T-439), read by tools/check-wcag-matrix.mjs and never printed.
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { foreign, table } from './public-pages.mjs';

const AXE_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];

/** { '1.4.3': ['color-contrast'], ... } for the rules axe-core runs under the tags the e2e helper uses. */
export function axeRulesByCriterion() {
  const axe = createRequire(import.meta.url)('axe-core');
  const by = {};
  for (const rule of axe.getRules(AXE_TAGS)) {
    for (const tag of rule.tags) {
      const m = /^wcag(\d)(\d)(\d+)$/.exec(tag);
      if (m) (by[`${m[1]}.${m[2]}.${m[3]}`] ??= []).push(rule.ruleId);
    }
  }
  return Object.fromEntries(Object.entries(by).sort(([a], [b]) => a.localeCompare(b, 'en', { numeric: true })));
}

const sum = (cells) => Object.values(cells ?? {}).reduce((s, c) => ({ pass: s.pass + c.pass, total: s.total + c.total }), { pass: 0, total: 0 });

/** The axe cells summed over every condition, and the 320 px reflow cells alone. */
function totals(d) {
  const all = Object.values(d.axe?.conditions ?? {}).reduce((s, cells) => { const x = sum(cells); return { pass: s.pass + x.pass, total: s.total + x.total }; }, { pass: 0, total: 0 });
  return { all, reflow: sum(d.axe?.conditions?.['320px']) };
}

/**
 * T-439. Per criterion, the named automated tests mapped to it and whether each is green in the recorded run (the
 * conformance data file): { '1.1.1': { tests: ['axe:image-alt', ...], red: [...], met: true } }. A criterion is met
 * internally only when (a) it has at least one test (an axe rule, or the 320 px reflow runs for 1.4.10), (b) every one
 * of them is green in that run. A run with no cells maps nothing. Not applicable and feature-scoped criteria are skipped.
 * ponytail: only axe rules and reflow have recorded per-run results today; a named spec joins when the final pass
 * records its result in the data file (d.wcag.specs).
 */
export function measuredCriteria(criteria, d) {
  const { all, reflow } = totals(d);
  const green = (x) => x.total > 0 && x.pass === x.total;
  const out = {};
  for (const k of criteria) {
    if (k.na) continue;
    const axe = k.scope || !all.total ? [] : (d.wcag?.rules?.[k.sc] ?? []).map((r) => `axe:${r}`);
    const reflowRuns = k.sc === '1.4.10' && reflow.total ? ['reflow-320px'] : [];
    const red = [...(green(all) ? [] : axe), ...(green(reflow) || !reflowRuns.length ? [] : reflowRuns)];
    out[k.sc] = { tests: [...axe, ...reflowRuns], red, met: axe.length + reflowRuns.length > 0 && red.length === 0 };
  }
  return out;
}

/** The ratchet (c): every criterion in `baseline` ({ met: ['1.1.1', ...] }) must still be mapped and green. Returns the problems. */
export function ratchetProblems(baseline, measured) {
  const problems = [];
  for (const sc of baseline.met ?? []) {
    const m = measured[sc];
    if (!m) problems.push(`${sc}: no longer a measurable criterion (removed from the criteria file, not applicable, or feature-scoped)`);
    else if (!m.tests.length) problems.push(`${sc}: lost all its mapped tests`);
    else if (m.red.length) problems.push(`${sc}: mapped test(s) not green in the recorded run: ${m.red.join(', ')}`);
  }
  return problems;
}

/** @param c the copy helper, @param d the conformance data, @param criteriaPath the committed criteria file */
export function wcagSection(c, d, criteriaPath) {
  const { t } = c;
  const { criteria } = JSON.parse(readFileSync(criteriaPath, 'utf8'));
  const { all, reflow } = totals(d);
  const counts = { partly: 0, none: 0, na: 0 };
  const rows = criteria.map((k) => {
    // A criterion about one feature (the demo video, hold timers, speech) is not measured by a rule that checks a page's markup.
    const rules = k.scope ? [] : (d.wcag?.rules?.[k.sc] ?? []);
    const how = [];
    if (rules.length && all.total) how.push(t('conf.wcag.how.axe', { P1: rules.join(', '), N1: all.pass, N2: all.total }));
    if (k.sc === '1.4.10' && reflow.total) how.push(t('conf.wcag.how.reflow', { N1: reflow.pass, N2: reflow.total }));
    const state = k.na ? 'na' : how.length ? 'partly' : 'none';
    const scope = k.scope ? t(`conf.wcag.scope.${k.scope}`) : '';
    const none = k.scope ? t('conf.wcag.how.scoped', { P1: scope }) : t('conf.wcag.how.none');
    counts[state] += 1;
    const planned = k.methods.map((m) => t(`conf.wcag.method.${m}`)).join(', ');
    return [
      foreign(c.locale, `${k.sc} ${k.title} (${k.level})`),
      t(`conf.wcag.status.${state}`),
      k.na ? t(`conf.wcag.na.${k.na}`) : how.length ? how.join(' ') : none,
      k.na ? '' : `${planned}${k.scope ? ` (${scope})` : ''}`,
    ];
  });
  return {
    h: 'conf.wcag.h',
    blocks: [
      ['p', 'conf.wcag.p'],
      ['p', 'conf.wcag.summary', { N1: criteria.length, N2: counts.partly, N3: counts.none, N4: counts.na }],
      ['raw', table(t('conf.wcag.caption'), ['criterion', 'status', 'how', 'planned'].map((k) => t(`conf.wcag.col.${k}`)), rows)],
      ['p', 'conf.wcag.limit'],
    ],
  };
}
