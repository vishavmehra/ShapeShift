// `build`, `audit` and `sign`: the commands that write the attest files. cli.ts dispatches to them; `pipeline` calls them in order.
// Like cli.ts, nothing here touches `process`: it prints through `io` and returns an exit code.
import { join } from 'node:path';
import { auditInBrowser } from './audit-browser';
import { buildSite } from './build';
import type { AuditJob, BuildOptions, BuildSet, PlanEntry } from './build';
import type { Compared } from './agents/compare';
import { buildOptions } from './build-options';
import { readFileSync } from 'node:fs';
import { httpClient } from './copy-client';
import type { WriterClient } from './copy-writer';
import { proposalStats, readProposals, PROPOSALS_FILE_VERSION } from './search/propose';
import { makeAsk } from './search/proposer';
import type { AskFn, ProposalSource } from './search/proposer';
import type { SearchFlags } from './build-options';
import {
  ATTEST_DIR,
  BUILD_FILE,
  ENV_SIGNING_KEY,
  ENV_SIGNING_KEY_ID,
  ENV_SOURCE_DATE,
  EXIT,
  MODES,
  PROPOSALS_FILE,
  PUBLIC_KEY_FILE,
  RECORDS_FILE,
} from './config';
import { CliError } from './errors';
import { writeJson } from './files';
import { signerFromSeed } from './keys';
import { AUDIT_MSG, MSG } from './messages';
import { PROPOSAL_MSG, SEARCH_MSG } from './messages-owner';
import { writePlans } from './plans-file';
import { readBuildSet } from './read-build';
import { checksPass } from '../../core/src/audit/checks';
import { signSet, timestampFrom } from './sign';
import { SEARCH } from './search/config';
import { cliFile, loadSite } from './site-files';
import type { Env, Io } from './cli';

/**
 * Model proposals for the search (opt-in). The recorded file is always replayed when it is there; a model is asked only when `ask` is
 * given (`--llm-proposals`), and only for archives the file lacks. A build with no file and no `ask` is the plain seeded search.
 */
export function proposalSource(siteDir: string, ask?: AskFn): ProposalSource | undefined {
  const file = readProposals(join(siteDir, ATTEST_DIR, PROPOSALS_FILE));
  if (file === undefined && ask === undefined) return undefined;
  return { replay: new Map(Object.entries(file?.archives ?? {})), ...(ask ? { ask } : {}), used: new Map() };
}

export const withProposals = (options: BuildOptions, source: ProposalSource | undefined): BuildOptions =>
  options.search === undefined || source === undefined ? options : { search: { ...options.search, proposals: source } };

/** `--llm-proposals`: the model call, from the injected client or the environment's key. The key is read only by httpClient. */
export function askFor(flag: boolean | undefined, env: Env, writer?: WriterClient): AskFn | undefined {
  return flag === true ? makeAsk(writer ?? httpClient(env), readFileSync(cliFile('prompts/mutate.txt'), 'utf8')) : undefined;
}

/** Record what the build asked, if it asked; say what it replayed or recorded. */
function saveProposals(siteDir: string, source: ProposalSource | undefined, io: Io): void {
  if (source === undefined || source.used.size === 0) return;
  const rel = `${ATTEST_DIR}/${PROPOSALS_FILE}`;
  const archives = Object.fromEntries([...source.used.entries()].sort(([a], [b]) => (a < b ? -1 : 1)));
  const stats = proposalStats({ archives });
  if ([...source.used.keys()].every((k) => source.replay.has(k))) {
    io.out(PROPOSAL_MSG.replayed(stats.asked, stats.valid, rel));
    return;
  }
  writeJson(join(siteDir, ATTEST_DIR, PROPOSALS_FILE), { v: PROPOSALS_FILE_VERSION, archives });
  io.out(PROPOSAL_MSG.wrote(stats.asked, stats.valid, stats.discarded, rel));
}

const buildPath = (siteDir: string): string => join(siteDir, ATTEST_DIR, BUILD_FILE);
const buildLabel = `${ATTEST_DIR}/${BUILD_FILE}`;

/** The set written by an earlier build or audit, or undefined when there is none we can read. */
export function previousSet(siteDir: string): BuildSet | undefined {
  try {
    return readBuildSet(buildPath(siteDir), buildLabel);
  } catch {
    return undefined;
  }
}

/** The options that rebuild the set `saved` describes: the same seed, evaluations and rejected plans, and the recorded model proposals replayed. */
export function replayOptions(siteDir: string, saved: BuildSet | undefined, rejected: readonly string[] = saved?.search?.rejected ?? []): BuildOptions {
  const meta = saved?.search;
  return meta === undefined ? {} : withProposals({ search: { seed: meta.seed, evalsPerStep: meta.evalsPerStep, rejected } }, proposalSource(siteDir));
}

/** The lines about the layout search that follow a build or an audit: what it did, and what it left out. */
function searchLines(set: BuildSet, skipped: readonly string[]): string[] {
  const m = set.search;
  return m === undefined ? [] : [SEARCH_MSG.summary(m.seed, m.archives, m.evals, m.improved, m.niches, m.unserved), ...(skipped.length > 0 ? [SEARCH_MSG.skipped(skipped.join('; '))] : [])];
}

const refusedText = (refusals: readonly { who: string; errors: readonly string[] }[]): string =>
  `${MSG.refused(refusals.length)}\n${refusals.map((r) => MSG.refusal(r.who, r.errors)).join('\n')}`;

export async function build(siteDir: string, flags: SearchFlags, io: Io, ask?: AskFn): Promise<number> {
  const previous = previousSet(siteDir);
  const started = Date.now();
  const proposals = proposalSource(siteDir, ask);
  const outcome = await buildSite(await loadSite(siteDir), previous, withProposals(buildOptions(flags, previous), proposals));
  if (!outcome.ok) {
    io.err(refusedText(outcome.refusals));
    return EXIT.refused;
  }
  saveProposals(siteDir, proposals, io);
  writeJson(buildPath(siteDir), outcome.set);
  const wrote = writePlans(siteDir, outcome.set, outcome.jobs);
  io.out([MSG.built(outcome.set.plans.length, buildLabel, outcome.set.audit), wrote, ...searchLines(outcome.set, outcome.seedFailures)].join('\n'));
  // Timing is for the person at the terminal; it is never written to a file, so the files stay reproducible.
  io.out(SEARCH_MSG.took(Date.now() - started));
  return EXIT.ok;
}

/** An elite-only plan: built for a class and bin by the search, in no mode's base set. */
const eliteOnly = (p: PlanEntry): boolean => p.for.every((f) => !(MODES as readonly string[]).includes(f.split(/[@+]/)[0] ?? ''));

/** What `audit` leaves besides its exit code: the regression rows of the layouts it shipped (none without a search). */
export interface AuditResult {
  readonly code: number;
  readonly regression: readonly Compared[];
  /** Every audit job of the set it shipped: the Hindi reader draws these (hindi.ts) without a second build. */
  readonly jobs: readonly AuditJob[];
}

export async function audit(siteDir: string, io: Io): Promise<number> {
  return (await auditSite(siteDir, io)).code;
}

export async function auditSite(siteDir: string, io: Io): Promise<AuditResult> {
  const site = await loadSite(siteDir);
  const saved = previousSet(siteDir);
  if (saved === undefined) throw new CliError(AUDIT_MSG.noBuild(buildLabel));
  const meta = saved.search;
  // The recorded model proposals, if the site has them, are replayed so the audit rebuilds the very set `build` wrote.
  const optionsFor = (rejected: readonly string[]): BuildOptions => replayOptions(siteDir, saved, rejected);
  let outcome = await buildSite(site, saved, optionsFor(meta?.rejected ?? []));
  if (!outcome.ok) {
    io.err(refusedText(outcome.refusals));
    return { code: EXIT.refused, regression: [], jobs: [] };
  }
  // The recomputed plans must be the ones in build.json: otherwise the committed file is stale.
  const same = outcome.set.plans.length === saved.plans.length && outcome.set.plans.every((p, i) => p.planHash === saved.plans[i]?.planHash);
  if (!same || outcome.set.catalogHash !== saved.catalogHash) throw new CliError(AUDIT_MSG.stale(buildLabel));
  let jobsRun = 0;
  let replaced = 0;
  let set = outcome.set;
  const audited = new Set<string>();
  const rejected = new Set(meta?.rejected ?? []);
  for (let round = 0; ; round += 1) {
    const pending = outcome.jobs.filter((j) => !audited.has(j.planHash));
    const result = await auditInBrowser({ siteDir, site, set: outcome.set, jobs: pending });
    set = result.set;
    jobsRun += result.jobsRun;
    for (const j of pending) audited.add(j.planHash);
    // A layout the search added that the browser audit rejects is replaced by the next best (the base plans of the
    // three modes always ship: a failing one signs as "fail" and the browser audits it live).
    const rejects = set.plans.filter((p) => eliteOnly(p) && !checksPass(p.checks)).map((p) => p.planHash as string);
    if (meta === undefined || rejects.length === 0 || round >= SEARCH.auditRounds) break;
    for (const h of rejects) rejected.add(h);
    replaced += rejects.length;
    const next = await buildSite(site, set, optionsFor([...rejected]));
    if (!next.ok) {
      io.err(refusedText(next.refusals));
      return { code: EXIT.refused, regression: [], jobs: [] };
    }
    outcome = next;
  }
  writeJson(buildPath(siteDir), set);
  writePlans(siteDir, set, outcome.jobs);
  for (const p of set.plans) {
    if (!checksPass(p.checks)) io.out(AUDIT_MSG.fail(p.step, p.for.join(','), p.audit?.error ?? p.audit?.rules.join(',') ?? 'not audited'));
  }
  const pass = set.plans.filter((p) => checksPass(p.checks)).length;
  if (replaced > 0) io.out(SEARCH_MSG.replaced(replaced));
  io.out(AUDIT_MSG.summary(pass, set.plans.length - pass, jobsRun, buildLabel));
  return { code: EXIT.ok, regression: outcome.regression, jobs: outcome.jobs };
}

export async function sign(siteDir: string, flags: { ts?: string | undefined; keyId?: string | undefined }, env: Env, io: Io): Promise<number> {
  const signer = signerFromSeed(env[ENV_SIGNING_KEY], flags.keyId ?? env[ENV_SIGNING_KEY_ID]);
  const ts = timestampFrom(flags.ts, env[ENV_SOURCE_DATE]);
  const set = readBuildSet(buildPath(siteDir), buildLabel);
  const signed = await signSet(set, signer, ts);
  writeJson(join(siteDir, ATTEST_DIR, RECORDS_FILE), signed.records);
  writeJson(join(siteDir, ATTEST_DIR, PUBLIC_KEY_FILE), signed.keys);
  io.out(MSG.signed(signed.records.records.length, signer.keyId));
  return EXIT.ok;
}

