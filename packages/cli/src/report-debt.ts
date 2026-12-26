// The steps-and-words section of the owner report (audit.md 6B.1 F10): per mode, the screens of the task and the
// words on them. Counts from debt.ts; every word here is a copy key.
import type { Translate } from './report-copy';
import { esc, p, section, table } from './report-dom';
import type { ReportData } from './report-model';

export function debtSection(t: Translate, d: ReportData): string {
  const intro = p(t('report.debt.intro'));
  if (d.debt === undefined || d.debt.length === 0) return section(t, 'report.debt.title', intro + p(t('report.debt.none')));
  return section(
    t,
    'report.debt.title',
    intro +
      table(
        t,
        'cap-debt',
        'report.debt.caption',
        ['report.debt.mode', 'report.debt.screens', 'report.debt.most', 'report.debt.mean'],
        d.debt.map((m) => [esc(t(`report.debt.mode.${m.mode}`)), esc(String(m.screens)), esc(t('report.debt.most.value', { words: m.mostWords, step: m.mostStep })), esc(String(m.meanWords))]),
      ) +
      p(t('report.debt.note')),
  );
}
