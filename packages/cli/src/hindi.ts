// The Hindi-only reader's sweep (T-634, testing.md 9): every plan of a build, drawn in Hindi in each mode it ships in, with the
// chrome the shell adds, read as a person who sees no Latin letters would read it (hindi-read.ts). A control or heading that
// loses everything is a failure, except a name the glossary keeps in Latin and a value the site's data supplies: those are
// findings, listed so a person can decide, never failures. A plan the Hindi table cannot draw (a missing key) is a failure.
// Deterministic: the sample data is fixed, the order is the build's. The file holds screen ids, element names and
// the failing copy (an excerpt), never a visitor's value.
import { renderPlan } from '../../core/src/compile/render';
import { priceFieldsOf } from '../../core/src/compile/schema-path';
import { createDataStore } from '../../core/src/data/store';
import { MODE_PLAIN } from '../../core/src/shell/modes';
import { buildCopyTable } from '../../core/src/text/tables';
import type { ActionName, CopyTableFile, Effect, JsonValue } from '../../core/src/types';
import { chromeSource } from './audit-chrome';
import type { AuditJob } from './build';
import { SAMPLE_CURRENCY } from './config';
import { CliError } from './errors';
import { HINDI } from './hindi-config';
import { byLength, excerpt, judge, seenIn } from './hindi-read';
import type { Kind, Known } from './hindi-read';
import { HINDI_MSG } from './messages-owner';
import { sampleData } from './sample-data';
import type { SiteInputs } from './site-files';

export interface HindiFailure {
  readonly step: string;
  readonly mode: string;
  readonly kind: Kind | 'unrenderable';
  readonly tag: string;
  /** An excerpt of the copy that loses everything, or the render fault (copy keys only) for a plan that cannot be drawn. */
  readonly text: string;
}

/** A Latin-only string that is not the copy's to change, with where it is. */
export interface HindiFinding {
  readonly reason: Known['reason'];
  readonly kind: Kind;
  readonly tag: string;
  readonly step: string;
  readonly modes: readonly string[];
  readonly count: number;
}

export interface HindiReport {
  readonly v: typeof HINDI.version;
  readonly locale: string;
  /** Plans drawn (a plan in two modes counts twice) and the control and heading strings read. */
  readonly drawn: number;
  readonly read: number;
  readonly failures: readonly HindiFailure[];
  readonly findings: readonly HindiFinding[];
}

/** Every string of the sample data that has a Latin letter, deeply: what a page of this site shows in Latin whatever the copy says. */
function dataStrings(value: JsonValue): string[] {
  if (typeof value === 'string') return /[A-Za-z]/.test(value) && !/^\d{4}-\d{2}-\d{2}/.test(value) ? [value] : [];
  if (Array.isArray(value)) return value.flatMap(dataStrings);
  if (typeof value === 'object' && value !== null) return Object.values(value).flatMap((v) => dataStrings(v as JsonValue));
  return [];
}

export function readHindi(site: SiteInputs, hindi: CopyTableFile, jobs: readonly AuditJob[]): HindiReport {
  const effects = new Map<string, Effect>(site.contracts.map((c) => [c.name, c.effect]));
  const built = buildCopyTable(hindi, { effects });
  if (!built.ok) throw new CliError(HINDI_MSG.badCopy(built.errors.map((e) => e.detail).join('; ')));
  const samples = sampleData(site.contracts);
  const data = createDataStore();
  for (const [action, value] of Object.entries(samples)) data.put(action as ActionName, value);
  const prices = new Set(site.contracts.flatMap((c) => (c.outputSchema === undefined ? [] : priceFieldsOf(c.outputSchema))));
  const names: Known[] = Object.values(site.glossary.names).map((n) => ({ text: n[HINDI.locale], reason: 'name' as const }));
  const values: Known[] = Object.values(samples).flatMap(dataStrings).map((text) => ({ text, reason: 'data' as const }));
  const chromeOf = chromeSource(site);

  const failures = new Map<string, HindiFailure>();
  const findings = new Map<string, { reason: Known['reason']; kind: Kind; tag: string; step: string; modes: string[]; count: number }>();
  let drawn = 0;
  let read = 0;
  const done = new Set<string>();
  for (const job of jobs) {
    const once = `${job.planHash}|${job.mode}`;
    if (done.has(once)) continue;
    done.add(once);
    const vault = new Set<string>();
    const rendered = renderPlan(job.plan, {
      copy: built.table,
      glossary: site.glossary,
      locale: built.table.meta.locale,
      plain: MODE_PLAIN[job.mode],
      data,
      currencyOf: (leaf) => (prices.has(leaf) ? SAMPLE_CURRENCY : undefined),
      // A sample, not a person (as the audit page does): recorded so the reader knows it is not copy.
      vault: { reveal: (key) => (vault.add(`Sample ${key}`), `Sample ${key}`) },
      chrome: chromeOf(job),
    });
    if (!rendered.ok) {
      const text = rendered.errors.map((e) => e.detail).join('; ');
      failures.set(`${job.plan.step}|${job.mode}|unrenderable|${text}`, { step: job.plan.step, mode: job.mode, kind: 'unrenderable', tag: 'plan', text });
      continue;
    }
    drawn += 1;
    const known = [...names, ...values, ...[...vault].map((text) => ({ text, reason: 'data' as const }))].sort(byLength);
    for (const s of seenIn(rendered.value)) {
      read += 1;
      const verdict = judge(s.text, known);
      if (verdict.kind === 'fail') failures.set(`${job.plan.step}|${job.mode}|${s.kind}|${s.text}`, { step: job.plan.step, mode: job.mode, kind: s.kind, tag: s.tag, text: excerpt(s.text) });
      if (verdict.kind === 'finding') {
        const key = `${verdict.reason}|${s.kind}|${s.tag}|${job.plan.step}`;
        const had = findings.get(key);
        if (had) {
          had.count += 1;
          if (!had.modes.includes(job.mode)) had.modes.push(job.mode);
        } else findings.set(key, { reason: verdict.reason, kind: s.kind, tag: s.tag, step: job.plan.step, modes: [job.mode], count: 1 });
      }
    }
  }
  const order = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
  return {
    v: HINDI.version,
    locale: built.table.meta.locale,
    drawn,
    read,
    failures: [...failures.entries()].sort(([a], [b]) => order(a, b)).map(([, f]) => f),
    findings: [...findings.entries()].sort(([a], [b]) => order(a, b)).map(([, f]) => ({ ...f, modes: [...f.modes].sort() })),
  };
}
