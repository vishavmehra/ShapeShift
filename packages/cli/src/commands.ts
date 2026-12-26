// The owner commands that read and write files around the pure modules: infer, lint, floor, report,
// verify and keygen. `build`, `audit` and `sign` stay in cli.ts. Like cli.ts, nothing here touches
// `process`: it prints through `io` and returns an exit code. A message names files, steps, rule ids
// and counts; never a key, a profile value or text from a page.
import { existsSync } from 'node:fs';
import { basename, join } from 'node:path';
import type { FlowGraph } from '../../core/src/types';
import {
  ATTEST_DIR,
  BUILD_FILE,
  EXIT,
  FLOOR_FILE,
  FLOWS_FILE,
  PLANS_FILE,
  PUBLIC_KEY_FILE,
  RECORDS_FILE,
  REFERENCE_VIEWPORTS,
  REGRESSION_FILE,
  REPORT_DIR,
  REPORT_PAGE,
  REPORT_STYLES,
} from './config';
import { CliError } from './errors';
import { jsonText, writeJson, writeText } from './files';
import { readFloor } from './floor-file';
import { readRegression } from './regression-file';
import { scanFloor } from './floor-scan';
import { unifiedDiff } from './flow-diff';
import type { InferProblem } from './infer';
import { inferFlow } from './infer';
import { loadInferInputs } from './infer-input';
import { writeKeyPair } from './keygen';
import { lintFlows } from './lint';
import type { Io } from './cli';
import { FLOOR_MSG, INFER_MSG, KEY_MSG, LINT_MSG, PLANS_MSG, REPORT_MSG, VERIFY_MSG } from './messages-owner';
import { debtOf } from './debt';
import type { Counted, ModeDebt } from './debt';
import { deriveFor } from '../../core/src/shell/modes';
import { createScreens } from '../../core/src/shell/screens';
import { checkPlans, readPlans } from './plans-file';
import type { PlansFile } from './plans-file';
import { prepareSite } from './build-deps';
import type { BuildSet } from './build';
import { readBuildSet } from './read-build';
import { makeTranslate } from './report-copy';
import { REPORT_CSS } from './report-css';
import { renderReport } from './report-html';
import { reportData } from './report-model';
import { coreFile, loadContracts, loadSite, readJson } from './site-files';
import { verifyAttest } from './verify';
import type { VerifyReport } from './verify';

const attestPath = (siteDir: string, name: string): string => join(siteDir, ATTEST_DIR, name);
const buildLabel = `${ATTEST_DIR}/${BUILD_FILE}`;

const problemText = (p: InferProblem): string =>
  p.kind === 'missing-schema' ? INFER_MSG.missingSchema(p.actions.join(', ')) : p.kind === 'no-irreversible' ? INFER_MSG.noIrreversible : INFER_MSG.noReconcile(p.action);

/** Copy keys the draft names that neither the engine's table nor the site's defines yet. */
function missingCopyKeys(siteDir: string, graph: FlowGraph): string[] {
  const keys = [graph.title_key, ...graph.steps.flatMap((s) => ('title_key' in s && s.title_key !== undefined ? [s.title_key] : []))];
  const known = new Set(Object.keys(readJson(coreFile('src/copy/en.json'), 'core copy/en.json') as object));
  if (existsSync(join(siteDir, 'copy', 'en.json'))) for (const k of Object.keys(readJson(join(siteDir, 'copy', 'en.json'), 'copy/en.json') as object)) known.add(k);
  return [...new Set(keys)].filter((k) => !known.has(k)).sort();
}

export async function infer(siteDir: string, write: boolean, io: Io): Promise<number> {
  const { contracts } = await loadInferInputs(siteDir);
  const result = inferFlow(contracts);
  if (!result.ok) throw new CliError(problemText(result.problem));
  // A draft the flow checks refuse is an inference bug or a site we cannot read: say so, write nothing.
  const checked = lintFlows(result.graph, { contracts, review: undefined });
  if (checked.findings.length > 0) {
    io.err([INFER_MSG.invalid(checked.findings.length), ...checked.findings.map((f) => INFER_MSG.finding(f.rule, f.detail))].join('\n'));
    return EXIT.refused;
  }
  const path = join(siteDir, FLOWS_FILE);
  const draft = jsonText(result.graph);
  // The owner's file is compared as JSON, so its own layout does not show up as change.
  const current = existsSync(path) ? jsonText(readJson(path, FLOWS_FILE)) : undefined;
  const diff = unifiedDiff(current ?? '', draft);
  if (current === undefined) io.out([INFER_MSG.noFile, INFER_MSG.diffTo(FLOWS_FILE), ...diff].join('\n'));
  else if (diff.length === 0) io.out(INFER_MSG.same);
  else io.out([INFER_MSG.diffFrom(FLOWS_FILE), INFER_MSG.diffTo(FLOWS_FILE), ...diff].join('\n'));
  for (const n of result.notes) {
    io.out(n.kind === 'unused' ? INFER_MSG.unused(n.action) : n.kind === 'other-irreversible' ? INFER_MSG.otherIrreversible(n.action) : INFER_MSG.optional(n.action, n.arg ?? ''));
  }
  const copyKeys = missingCopyKeys(siteDir, result.graph);
  if (copyKeys.length > 0) io.out(INFER_MSG.copyKeys(copyKeys.join(', ')));
  if (!write) {
    io.out(INFER_MSG.hint);
    return EXIT.ok;
  }
  if (current !== draft) writeJson(path, result.graph);
  io.out(INFER_MSG.wrote(FLOWS_FILE));
  return EXIT.ok;
}

export async function lint(siteDir: string, json: boolean, io: Io): Promise<number> {
  const source = await loadContracts(siteDir, 'optional');
  const outcome = lintFlows(readJson(join(siteDir, FLOWS_FILE), FLOWS_FILE), source);
  const ok = outcome.findings.length === 0;
  if (json) {
    io.out(
      jsonText({ ok, flow: outcome.flow ?? null, steps: outcome.steps, violations: outcome.findings, againstActions: outcome.againstActions, reviewChecked: outcome.reviewChecked }).trimEnd(),
    );
    return ok ? EXIT.ok : EXIT.violations;
  }
  if (ok) io.out(LINT_MSG.pass(outcome.flow ?? '', outcome.steps));
  else io.out([LINT_MSG.fail(outcome.findings.length), ...outcome.findings.map((f) => LINT_MSG.line(f.rule, f.detail))].join('\n'));
  if (!outcome.againstActions) io.out(LINT_MSG.stage);
  else if (!outcome.reviewChecked) io.out(LINT_MSG.noBasis);
  return ok ? EXIT.ok : EXIT.violations;
}

export async function floor(siteDir: string, io: Io): Promise<number> {
  const found = await scanFloor(siteDir, basename(siteDir));
  writeJson(attestPath(siteDir, FLOOR_FILE), found);
  io.out(FLOOR_MSG.scanned(found.pages.length, found.pages.reduce((n, p) => n + p.violations.length, 0), `${ATTEST_DIR}/${FLOOR_FILE}`));
  return EXIT.ok;
}

/** The records' state, or undefined when the site has no signed records at all. */
async function checkRecords(siteDir: string): Promise<VerifyReport | undefined> {
  const records = attestPath(siteDir, RECORDS_FILE);
  const keys = attestPath(siteDir, PUBLIC_KEY_FILE);
  if (!existsSync(records) || !existsSync(keys)) return undefined;
  const set = readBuildSet(attestPath(siteDir, BUILD_FILE), buildLabel);
  const checked = await verifyAttest(set, readJson(records, `${ATTEST_DIR}/${RECORDS_FILE}`), readJson(keys, `${ATTEST_DIR}/${PUBLIC_KEY_FILE}`), {
    records: `${ATTEST_DIR}/${RECORDS_FILE}`,
    keys: `${ATTEST_DIR}/${PUBLIC_KEY_FILE}`,
  });
  return checked;
}

/** Steps and words per screen, when the plan bodies are there and stand up against the build; undefined otherwise. */
async function debtFigures(siteDir: string, set: BuildSet): Promise<readonly ModeDebt[] | undefined> {
  const bodies = readPlans(attestPath(siteDir, PLANS_FILE));
  if (bodies === undefined || (await checkPlans(bodies, set)).length > 0) return undefined;
  const prepared = prepareSite(await loadSite(siteDir));
  // The shell's own count of which steps start a screen in a mode (a merged run is one screen, the lean room page is one).
  const viewport = REFERENCE_VIEWPORTS[0];
  const screens = viewport === undefined ? undefined : createScreens(prepared.depsFor(viewport));
  const counted: Counted = (mode, step) => screens?.counted?.(step, deriveFor(mode)) ?? true;
  return debtOf(prepared.graph, prepared.copy, set, bodies as PlansFile, counted);
}

export async function report(siteDir: string, io: Io): Promise<number> {
  const set = readBuildSet(attestPath(siteDir, BUILD_FILE), buildLabel);
  const signed = await checkRecords(siteDir);
  const debt = await debtFigures(siteDir, set);
  const html = renderReport(reportData(set, signed, readFloor(attestPath(siteDir, FLOOR_FILE)), readRegression(attestPath(siteDir, REGRESSION_FILE)), debt), makeTranslate());
  const dir = join(siteDir, ATTEST_DIR, REPORT_DIR);
  writeText(join(dir, REPORT_PAGE), html);
  writeText(join(dir, REPORT_STYLES), REPORT_CSS);
  io.out(REPORT_MSG.wrote(`${ATTEST_DIR}/${REPORT_DIR}/${REPORT_PAGE}`, REPORT_STYLES));
  return EXIT.ok;
}

export async function verify(siteDir: string, io: Io): Promise<number> {
  const outcome = await checkRecords(siteDir);
  if (outcome === undefined) throw new CliError(VERIFY_MSG.noRecords(`${ATTEST_DIR}/${RECORDS_FILE}`));
  if (outcome.problems.length > 0) {
    io.err([VERIFY_MSG.bad(outcome.problems.length), ...outcome.problems.map((p) => VERIFY_MSG.plan(p.planHash.slice(0, 12), p.step, p.problem))].join('\n'));
    return EXIT.refused;
  }
  io.out(VERIFY_MSG.ok(outcome.valid, outcome.passing, outcome.keyId));
  // The bodies behind the hashes, when the site ships them: each must hash to its key, and none may be missing.
  const bodies = readPlans(attestPath(siteDir, PLANS_FILE));
  if (bodies !== undefined) {
    const set = readBuildSet(attestPath(siteDir, BUILD_FILE), buildLabel);
    const faults = await checkPlans(bodies, set);
    if (faults.length > 0) {
      io.err([PLANS_MSG.bad(faults.length), ...faults.map((f) => `  ${f}`)].join('\n'));
      return EXIT.refused;
    }
    io.out(PLANS_MSG.ok(set.plans.length));
  }
  return EXIT.ok;
}

export function keygen(out: string | undefined, io: Io): number {
  if (out === undefined) throw new CliError(KEY_MSG.noOut);
  const made = writeKeyPair(out);
  io.out(KEY_MSG.wrote(made.publicPath));
  return EXIT.ok;
}
