// Conformance sections built from facts read out of the repository (tools/lib/site-facts.mjs): each site's manifest, its actions with
// their effect levels, the regression sweep of the shaped layouts, and the short answers judges ask for. Every visible word is a copy
// key (CLAUDE.md 4.2); this file holds structure only.
import { foreign, table } from './public-pages.mjs';

const yes = (t, flag) => t(flag ? 'conf.yes' : 'conf.no');

export function siteSections(c, d) {
  const { t, locale } = c;
  if (!d.sites?.length) return [];
  const peers = (s) => (s.peers.length ? foreign(locale, s.peers.join(', ')) : t('conf.sites.peers.none'));
  const manifests = {
    h: 'conf.sites.h',
    blocks: [
      ['p', 'conf.sites.p'],
      ['raw', table(t('conf.sites.caption'), ['site', 'network', 'peers', 'mcp'].map((k) => t(`conf.sites.col.${k}`)),
        d.sites.map((s) => [foreign(locale, s.brand), foreign(locale, `${s.network} (${s.frontMan})`), peers(s), yes(t, s.publicMcp)]))],
      ['p', 'conf.sites.note'],
    ],
  };
  const rows = d.sites.flatMap((s) => s.actions.map((a) => [
    { code: a.name }, foreign(locale, s.brand), t(`conf.effect.${a.effect}`), yes(t, a.tool), yes(t, a.review), yes(t, a.personal),
  ]));
  const actions = {
    h: 'conf.actions.h',
    blocks: [
      ['p', 'conf.actions.p'],
      ['raw', table(t('conf.actions.caption'), ['action', 'site', 'effect', 'tool', 'review', 'personal'].map((k) => t(`conf.actions.col.${k}`)), rows)],
    ],
  };
  return [manifests, actions];
}

export function regressionSection(c, d) {
  const { t } = c;
  const r = d.regression;
  const head = [['note', 'conf.regress.note'], ['p', 'conf.regress.p']];
  if (!r) return { h: 'conf.regress.h', blocks: [...head, ['p', 'conf.regress.none']] };
  const share = (x) => t('conf.regress.percent', { N1: Math.round(x * 100) });
  const tables = r.agents.map((a) => ['raw', table(t(`conf.regress.caption.${a.agent}`),
    ['setting', 'shaped', 'aa', 'ratio'].map((k) => t(`conf.regress.col.${k}`)),
    a.points.map((p) => [a.agent === 'reader' ? t('conf.regress.setting.reader') : t(`conf.regress.setting.${a.agent}`, { N1: p.param }),
      share(p.shaped), share(p.aa), p.ratio.toFixed(2)]))]);
  return {
    h: 'conf.regress.h',
    blocks: [...head, ['p', 'conf.regress.run', { N1: r.seed, N2: r.niches, N3: r.trials }], ...tables, ['p', 'conf.regress.reading']],
  };
}

/** The short answers judges ask for (README "Questions judges ask"), each pointing at the evidence on this page. */
export const faqSection = () => ({
  h: 'conf.faq.h',
  blocks: [1, 2, 3, 4, 5].flatMap((n) => [['h3', `conf.faq.q${n}`], ['p', `conf.faq.a${n}`]]),
});

/**
 * What the CI workflow runs (the jobs are read from .github/workflows/ci.yml) and, when a run was saved, its date, result and each
 * job's result. No badge image: a page may not load from another origin. Null when the workflow file is absent.
 */
export function ciSection(c, d) {
  const { t, has, locale } = c;
  if (!d.ci?.jobs?.length) return null;
  const run = d.ci.run;
  const result = (name) => {
    const r = run?.jobs.find((j) => j.name === name)?.result;
    if (!run) return t('conf.ci.result.none');
    return t(has(`conf.ci.result.${r}`) ? `conf.ci.result.${r}` : 'conf.ci.result.other');
  };
  const rows = d.ci.jobs.map((j) => [foreign(locale, j.name), has(`conf.ci.job.${j.id}`) ? t(`conf.ci.job.${j.id}`) : '', result(j.name)]);
  const resultKey = run && has(`conf.ci.result.${run.result}`) ? `conf.ci.result.${run.result}` : 'conf.ci.result.other';
  return {
    h: 'conf.ci.h',
    blocks: [
      ['p', 'conf.ci.p'],
      ['raw', table(t('conf.ci.caption'), ['job', 'covers', 'result'].map((k) => t(`conf.ci.col.${k}`)), rows)],
      run ? ['p', 'conf.ci.stamp', { P1: run.date, P2: t(resultKey) }] : ['p', 'conf.ci.none'],
      ...(run ? [['links', [[run.url, t('conf.ci.link')]]]] : []),
    ],
  };
}
