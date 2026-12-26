// The owner report's numbers, from the files `build`, `audit`, `sign` and `floor` wrote. PURE. Nothing is
// computed that the files do not say: a class is a mode at a viewport (the label before a hold variant's
// "+"), a screen passes when core's `checksPass` says so, and "signed" counts only records that verify.
import { checksPass } from '../../core/src/audit/checks';
import type { BuildSet } from './build';
import type { RegressionReport } from './agents/report';
import type { ModeDebt } from './debt';
import type { FloorFile } from './floor-file';
import type { VerifyReport } from './verify';

export interface ClassRow {
  readonly label: string;
  readonly screens: number;
  readonly pass: number;
  readonly fail: number;
}

export interface FailedScreen {
  readonly step: string;
  readonly builds: readonly string[];
  /** Failed rule ids or the reason the audit could not run; undefined when no audit ran at all. */
  readonly why: string | undefined;
}

export interface ReportData {
  readonly site: string;
  readonly audit: BuildSet['audit'];
  readonly catalogVersion: string;
  readonly catalogHash: string;
  readonly screens: number;
  readonly passing: number;
  readonly classes: readonly ClassRow[];
  readonly failures: readonly FailedScreen[];
  /** From `verify`; undefined when the site has no signed records. */
  readonly signed: { readonly total: number; readonly valid: number; readonly passing: number; readonly keyId: string } | undefined;
  /** From `floor`; undefined when the scan has not run. */
  readonly floor: FloorFile | undefined;
  /** From `regress`; undefined when the agents have not run. */
  readonly regression: RegressionReport | undefined;
  /** From the plan bodies and the site's copy; undefined when the bodies are missing. */
  readonly debt: readonly ModeDebt[] | undefined;
}

/** Hash digits shown: enough to tell two catalogs apart on a page. */
const HASH_SHOWN = 12;

export function reportData(set: BuildSet, signed: VerifyReport | undefined, floor: FloorFile | undefined, regression?: RegressionReport, debt?: readonly ModeDebt[]): ReportData {
  const classes = new Map<string, { screens: Set<string>; pass: Set<string> }>();
  for (const plan of set.plans) {
    for (const build of plan.for) {
      const label = build.split('+')[0] ?? build;
      const row = classes.get(label) ?? { screens: new Set<string>(), pass: new Set<string>() };
      row.screens.add(plan.planHash);
      if (checksPass(plan.checks)) row.pass.add(plan.planHash);
      classes.set(label, row);
    }
  }
  const failed = set.plans.filter((p) => !checksPass(p.checks));
  return {
    site: set.site,
    audit: set.audit,
    catalogVersion: set.catalogVersion,
    catalogHash: set.catalogHash.slice(0, HASH_SHOWN),
    screens: set.plans.length,
    passing: set.plans.length - failed.length,
    classes: [...classes.entries()]
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([label, row]) => ({ label, screens: row.screens.size, pass: row.pass.size, fail: row.screens.size - row.pass.size })),
    failures: failed.map((p) => ({
      step: p.step,
      builds: p.for,
      why: p.audit === undefined ? undefined : (p.audit.error ?? (p.audit.rules.length > 0 ? p.audit.rules.join(', ') : undefined)),
    })),
    signed:
      signed === undefined
        ? undefined
        : { total: set.plans.length, valid: signed.valid, passing: signed.passing, keyId: signed.keyId },
    floor,
    regression,
    debt,
  };
}
