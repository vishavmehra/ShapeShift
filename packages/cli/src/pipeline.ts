// `shapeshift pipeline [siteDir]`: the owner flow O-3 to O-5 in one command (flow.md 15, architecture.md 9), in the order the
// build architecture draws it: lint the flow, build every screen and run the seeded layout search, audit each plan in the
// browser (a layout it rejects is replaced by the next best), score the layouts with the regression agents (and read each plan in Hindi), scan the original
// pages, sign (when the key is in the environment) and verify, then write the owner report. It stops at the first step that
// fails and returns that step's exit code. Nothing here is new logic: each step is the command of the same name, so the files
// it writes are byte-for-byte what the separate commands write. The clock is for the terminal only.
import { readdirSync } from 'node:fs';
import { auditSite, build, previousSet, sign } from './build-commands';
import type { AskFn } from './search/proposer';
import type { SearchFlags } from './build-options';
import { floor, lint, report, verify } from './commands';
import { ENV_SIGNING_KEY, EXIT, FLOOR_PAGE } from './config';
import { PIPE_MSG } from './messages-owner';
import { hindiSweep } from './hindi-command';
import { writeRegression } from './regress';
import type { Env, Io } from './cli';

export interface PipelineFlags extends SearchFlags {
  readonly ts?: string | undefined;
  readonly keyId?: string | undefined;
}

const hasPages = (siteDir: string): boolean => readdirSync(siteDir).some((f) => FLOOR_PAGE.test(f));

export async function pipeline(siteDir: string, flags: PipelineFlags, env: Env, io: Io, ask?: AskFn): Promise<number> {
  const started = Date.now();
  const total = 7;
  const step = (n: number, name: string): void => io.out(PIPE_MSG.step(n, total, name));
  const stop = (code: number): boolean => code !== EXIT.ok;

  step(1, 'lint');
  let code = await lint(siteDir, false, io);
  if (stop(code)) return code;

  step(2, 'build');
  code = await build(siteDir, flags, io, ask);
  if (stop(code)) return code;

  step(3, 'audit');
  const audited = await auditSite(siteDir, io);
  if (stop(audited.code)) return audited.code;

  // The rows are those of the layouts the audit shipped, so the sweep scores what is signed, with no second search.
  step(4, 'regression agents');
  const search = previousSet(siteDir)?.search;
  if (search === undefined || audited.regression.length === 0) io.out(PIPE_MSG.noRegression);
  else writeRegression(siteDir, audited.regression, { seed: search.seed, evalsPerStep: search.evalsPerStep }, io);
  // The Hindi reader draws the very jobs the audit ran. It reports like the agents: a failure is printed and written, and the owner decides.
  await hindiSweep(siteDir, audited.jobs, io);

  step(5, 'floor');
  if (hasPages(siteDir)) {
    code = await floor(siteDir, io);
    if (stop(code)) return code;
  } else io.out(PIPE_MSG.noPages);

  step(6, 'sign and verify');
  if (env[ENV_SIGNING_KEY] === undefined || env[ENV_SIGNING_KEY] === '') io.out(PIPE_MSG.notSigned(ENV_SIGNING_KEY));
  else {
    code = await sign(siteDir, { ts: flags.ts, keyId: flags.keyId }, env, io);
    if (stop(code)) return code;
    code = await verify(siteDir, io);
    if (stop(code)) return code;
  }

  step(7, 'report');
  code = await report(siteDir, io);
  if (stop(code)) return code;
  io.out(PIPE_MSG.done(((Date.now() - started) / 1000).toFixed(1)));
  return EXIT.ok;
}
