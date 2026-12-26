/**
 * Who judges a PF-08 timing. performance.md 9.2 PF-08 is a timing budget, and docs/testing.md section 11 says where timings are judged: "a shared runner is
 * noisy, so a timing gates a release, not a merge" (nightly.yml says the same). The merge-gating `head` job runs these specs on a shared GitHub runner
 * with no GPU, where the CPU path of the model costs about 260 ms a frame (CI run on db444f6: p95 263 ms, 97% of one core), so there the number is
 * MEASURED AND RECORDED, never hidden: the result file keeps status "fail" if it is over, the test carries an annotation, and the run log gets a
 * GitHub warning line with the figure. It is asserted (the test fails over budget) everywhere else: on a dev machine, and in any CI run that sets
 * SS_PERF_GATE=1 (a release or nightly run). Every other head test still gates the merge. No threshold is touched.
 */
import type { TestInfo } from '@playwright/test';

export const gatesTiming = (): boolean => process.env['CI'] === undefined || process.env['SS_PERF_GATE'] === '1';

/** Say, where a reader of the run will see it, that this figure was recorded and not judged. Numbers only (R6). */
export function recordUngated(info: TestInfo, id: string, withinBudget: boolean, what: string): void {
  const verdict = withinBudget ? 'within budget' : 'OVER budget';
  info.annotations.push({ type: 'recorded, not gated (shared runner)', description: `${id} ${verdict}: ${what}` });
  console.log(`::${withinBudget ? 'notice' : 'warning'} title=${id} ${verdict}, recorded not gated on a shared runner (docs/testing.md section 11)::${what}`);
}
