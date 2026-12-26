// `shapeshift regress`: the regression agents' sweep (testing.md section 9) over every layout family the search
// serves, written to attest/regression.json. It runs the same seeded search as `build` (the seed, the evaluation
// count and the rejected plans come from attest/build.json unless flags replace them), so the layouts it scores are
// the ones build ships. Deterministic: the same seed gives the same file. The clock is for the terminal only.
// Not human outcomes: see agents/report.ts and the report section.
import { join } from 'node:path';
import { summarise } from './agents/report';
import type { Compared } from './agents/compare';
import { prepareSite } from './build-deps';
import { proposalSource } from './build-commands';
import type { BuildOptions } from './build';
import { ATTEST_DIR, EXIT, REFERENCE_VIEWPORTS, REGRESSION_FILE } from './config';
import { writeJson } from './files';
import { holdVariants } from './hold-variants';
import type { Io } from './cli';
import { REGRESS_MSG } from './messages-owner';
import { searchViewport } from './search/run';
import { loadSite } from './site-files';

/** Summarise the agents' rows and write attest/regression.json, with the sentence that these are not human outcomes. */
export function writeRegression(siteDir: string, rows: readonly Compared[], run: { seed: number; evalsPerStep: number }, io: Io): void {
  const report = summarise(rows, run);
  writeJson(join(siteDir, ATTEST_DIR, REGRESSION_FILE), report);
  io.out([REGRESS_MSG.wrote(report.niches, `${ATTEST_DIR}/${REGRESSION_FILE}`, report.seed), REGRESS_MSG.note].join('\n'));
}

export async function regress(siteDir: string, options: BuildOptions, io: Io): Promise<number> {
  const search = options.search;
  if (search?.seed === undefined || search.evalsPerStep === undefined) return EXIT.usage;
  const started = Date.now();
  const prepared = prepareSite(await loadSite(siteDir));
  const holds = holdVariants(prepared.graph);
  const proposals = proposalSource(siteDir);
  const rows: Compared[] = [];
  for (const viewport of REFERENCE_VIEWPORTS) {
    const done = await searchViewport(prepared.depsFor(viewport), viewport, holds, { seed: search.seed, evalsPerStep: search.evalsPerStep, rejected: new Set(search.rejected ?? []), ...(proposals ? { proposals } : {}) });
    rows.push(...done.regression);
  }
  writeRegression(siteDir, rows, { seed: search.seed, evalsPerStep: search.evalsPerStep }, io);
  io.out(REGRESS_MSG.took(Date.now() - started));
  return EXIT.ok;
}
