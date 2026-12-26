// The owner report as one static HTML page (flow O-5): no script, no inline style, no web font, no
// external request; one stylesheet beside it. Every visible word comes through `t` (copy keys, see
// report-copy.ts); everything else on the page is data from the attest files, escaped here. Native
// elements only: one h1, h2 per section, tables with a caption and header cells, lists for lists.
import { el, esc, p, section, table } from './report-dom';
import type { Translate } from './report-copy';
import { debtSection } from './report-debt';
import { regressionSection } from './report-regression';
import type { ReportData } from './report-model';
import { REPORT_STYLES } from './config';

const row = (t: Translate, termKey: string, definition: string): string => el('dt', esc(t(termKey))) + el('dd', definition);

function summary(t: Translate, d: ReportData): string {
  const signed =
    d.signed === undefined
      ? t('report.summary.signed.none')
      : t('report.summary.signed.checked', { valid: d.signed.valid, total: d.signed.total, key: d.signed.keyId, passing: d.signed.passing });
  return section(
    t,
    'report.summary.title',
    el(
      'dl',
      row(t, 'report.summary.audit', esc(t(`report.summary.audit.${d.audit}`))) +
        row(t, 'report.summary.catalog', esc(t('report.summary.catalogValue', { version: d.catalogVersion, hash: d.catalogHash }))) +
        row(t, 'report.summary.screens', esc(String(d.screens))) +
        row(t, 'report.summary.passing', esc(String(d.passing))) +
        row(t, 'report.summary.failing', esc(String(d.screens - d.passing))) +
        row(t, 'report.summary.signed', esc(signed)),
    ),
  );
}

const classes = (t: Translate, d: ReportData): string =>
  section(
    t,
    'report.classes.title',
    table(
      t,
      'cap-classes',
      'report.classes.caption',
      ['report.classes.class', 'report.classes.screens', 'report.classes.pass', 'report.classes.fail'],
      d.classes.map((c) => [esc(c.label), esc(String(c.screens)), esc(String(c.pass)), esc(String(c.fail))]),
    ) + p(t('report.classes.note')),
  );

const failures = (t: Translate, d: ReportData): string =>
  section(
    t,
    'report.failures.title',
    d.failures.length === 0
      ? p(t('report.failures.none'))
      : table(
          t,
          'cap-failures',
          'report.failures.caption',
          ['report.failures.step', 'report.failures.builds', 'report.failures.why'],
          d.failures.map((f) => [esc(f.step), esc(f.builds.join(', ')), esc(f.why ?? t('report.failures.notRun'))]),
        ),
  );

function floor(t: Translate, d: ReportData): string {
  const intro = p(t('report.floor.intro'));
  if (d.floor === undefined) return section(t, 'report.floor.title', intro + p(t('report.floor.notMeasured')));
  const rows = d.floor.pages.flatMap((pg) => pg.violations.map((v) => [esc(pg.page), esc(v.rule), esc(v.impact), esc(String(v.nodes))]));
  const undecided = d.floor.pages
    .filter((pg) => pg.incomplete.length > 0)
    .map((pg) => el('li', esc(t('report.floor.undecided', { page: pg.page, rules: pg.incomplete.join(', ') }))))
    .join('');
  return section(
    t,
    'report.floor.title',
    intro +
      p(t('report.floor.scanned', { pages: d.floor.pages.length, engine: d.floor.engine, viewports: d.floor.viewports.join(', ') })) +
      (rows.length === 0
        ? p(t('report.floor.none'))
        : table(t, 'cap-floor', 'report.floor.caption', ['report.floor.page', 'report.floor.rule', 'report.floor.impact', 'report.floor.elements'], rows)) +
      (undecided === '' ? '' : el('ul', undecided)),
  );
}

const list = (t: Translate, keys: readonly string[]): string => el('ul', keys.map((k) => el('li', esc(t(k)))).join(''));

export function renderReport(d: ReportData, t: Translate): string {
  const title = t('report.title', { site: d.site });
  const head =
    '<meta charset="utf-8">' +
    '<meta name="viewport" content="width=device-width, initial-scale=1">' +
    el('title', esc(title)) +
    `<link rel="stylesheet" href="${esc(REPORT_STYLES)}">`;
  const main = el(
    'main',
    el('h1', esc(title)) +
      p(t('report.intro')) +
      summary(t, d) +
      classes(t, d) +
      failures(t, d) +
      floor(t, d) +
      debtSection(t, d) +
      regressionSection(t, d) +
      section(t, 'report.transcripts.title', p(t('report.transcripts.body'))) +
      section(t, 'report.limits.title', list(t, ['report.limits.automated', 'report.limits.notCompliance', 'report.limits.samples', 'report.limits.people', 'report.limits.viewports'])) +
      section(t, 'report.owner.title', list(t, ['report.owner.storage', 'report.owner.analytics', 'report.owner.privacy', 'report.owner.originals'])),
    { id: 'main' },
  );
  return `<!doctype html>\n<html lang="${esc(t('report.lang'))}"><head>${head}</head><body>${main}</body></html>\n`;
}
