// The gzip budgets of the engine bundle (D-80, PF-10: CORE_GZIP_KB in packages/core/src/config/thresholds.ts is the same 120; tools are plain
// JavaScript and cannot import the TypeScript, so tests/perf/pf-07-10-static.spec.ts holds the two together).
// NEW-40: the budget binds the PRODUCTION build only. A local or preview build carries ?ss_fault and the ?ss_debug panel, which production folds out,
// so tools/build-core.mjs prints its size and does not fail. What goes live is held to the budget twice more, on the file a visitor would receive:
// tools/check-production-build.mjs and deploy/stage.mjs (bundleSizeProblems below).
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';

export const BUDGET_GZIP = { 'shapeshift.js': 120 * 1024, 'shapeshift.css': 8 * 1024 };

/** Gzip level 9, the size a visitor receives (the same count tools/build-core.mjs prints). */
export const gzipSize = (bytes) => gzipSync(bytes, { level: 9 }).length;

/** Whether the budget fails the build in this environment name (local | preview | production). */
export const budgetBinds = (envName) => envName === 'production';

/** The word printed after the budget, and whether it fails the build: over budget fails only when the budget binds (production). */
export function budgetVerdict(gzip, budget, envName) {
  if (gzip <= budget) return { text: 'within', fails: false };
  return budgetBinds(envName) ? { text: 'OVER', fails: true } : { text: `over (${envName} build, budget binds production)`, fails: false };
}

const kb = (n) => `${(n / 1024).toFixed(1)} KB`;

/**
 * Short sentences for each bundle file in `dir` (a site's shapeshift/ folder) that is over its gzip budget; empty when within it. A file that is not
 * there is not reported here (deploy/stage.mjs reports a missing engine file itself).
 */
export function bundleSizeProblems(dir) {
  const out = [];
  for (const [name, budget] of Object.entries(BUDGET_GZIP)) {
    if (!existsSync(join(dir, name))) continue;
    const size = gzipSize(readFileSync(join(dir, name)));
    if (size > budget) out.push(`${name} is ${kb(size)} gzip, over the production budget of ${kb(budget)} (D-80)`);
  }
  return out;
}
