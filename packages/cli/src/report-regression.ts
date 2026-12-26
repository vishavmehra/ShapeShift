// The regression-agent section of the owner report (testing.md 13E): a table per agent with the completion of the
// shaped layouts and of the AA baseline page, and the effort ratios. Every word is a copy key; the note that these
// are NOT human outcomes comes first and is never left out. Numbers only from regression.json. There is no column for
// the typical page: its target size is an unsourced placeholder (NEW-8), so no ratio against it is ever printed.
import { el, esc, p, section, table } from './report-dom';
import type { Translate } from './report-copy';
import type { ReportPoint } from './agents/report';
import type { ReportData } from './report-model';

const pct = (t: Translate, share: number): string => esc(t('report.regression.percent', { n: Math.round(share * 100) }));
const ratio = (x: number): string => esc(x.toFixed(2));

function setting(t: Translate, agent: string, pt: ReportPoint): string {
  return esc(agent === 'reader' ? t('report.regression.setting.reader') : t(`report.regression.setting.${agent}`, { value: pt.param ?? 0 }));
}

export function regressionSection(t: Translate, d: ReportData): string {
  const intro = p(t('report.regression.note')) + p(t('report.regression.intro'));
  if (d.regression === undefined) return section(t, 'report.regression.title', intro + p(t('report.regression.none')));
  const tables = d.regression.agents.map((a) =>
    table(
      t,
      `cap-regression-${a.agent}`,
      `report.regression.caption.${a.agent}`,
      ['report.regression.setting', 'report.regression.completionShaped', 'report.regression.completionAa', 'report.regression.vsAa', 'report.regression.vsSolver'],
      a.points.map((pt) => [setting(t, a.agent, pt), pct(t, pt.completion.shaped), pct(t, pt.completion.aa), ratio(pt.ratio.aa), ratio(pt.ratio.solver)]),
    ),
  );
  const run = p(t('report.regression.run', { seed: d.regression.seed, niches: d.regression.niches, trials: d.regression.trials }));
  return section(t, 'report.regression.title', intro + run + tables.join('') + el('ul', ['report.regression.reading', 'report.regression.baselines'].map((k) => el('li', esc(t(k)))).join('')));
}
