// `shapeshift hindi [siteDir]` (T-634): the Hindi-only reader over every plan the build ships (hindi.ts), written to
// attest/hindi.json. Exit 2 when a control or heading loses everything without its Latin letters; the known Latin-only
// items (a glossary name, a value from the site's data) are findings and never change the exit code. Needs no key and no model.
import { join } from 'node:path';
import { buildSite } from './build';
import type { AuditJob } from './build';
import { previousSet, replayOptions } from './build-commands';
import { ATTEST_DIR, EXIT } from './config';
import { CliError } from './errors';
import { writeJson } from './files';
import { readHindi } from './hindi';
import { HINDI } from './hindi-config';
import { MSG } from './messages';
import { HINDI_MSG } from './messages-owner';
import { loadHindiCopy, loadSite } from './site-files';
import type { Io } from './cli';

const REL = `${ATTEST_DIR}/${HINDI.file}`;

/** Read `jobs` in Hindi, write attest/hindi.json and say what was found. The pipeline calls this with the jobs its audit ran. */
export async function hindiSweep(siteDir: string, jobs: readonly AuditJob[], io: Io): Promise<number> {
  const copy = loadHindiCopy(siteDir);
  if (copy === undefined) {
    io.out(HINDI_MSG.noCopy('copy/hi.json'));
    return EXIT.usage;
  }
  const report = readHindi(await loadSite(siteDir), copy, jobs);
  writeJson(join(siteDir, ATTEST_DIR, HINDI.file), report);
  io.out(HINDI_MSG.wrote(report.drawn, report.read, REL));
  for (const f of report.failures) io.out(HINDI_MSG.failure(f.step, f.mode, f.kind, f.text));
  if (report.findings.length > 0) io.out(HINDI_MSG.findings(report.findings.length, report.findings.map((f) => HINDI_MSG.finding(f.reason, f.step, f.kind)).join(', ')));
  io.out(HINDI_MSG.summary(report.failures.length));
  return report.failures.length === 0 ? EXIT.ok : EXIT.violations;
}

export async function hindi(siteDir: string, io: Io): Promise<number> {
  const saved = previousSet(siteDir);
  const built = await buildSite(await loadSite(siteDir), saved, replayOptions(siteDir, saved));
  if (!built.ok) throw new CliError(MSG.refused(built.refusals.length), EXIT.refused);
  return hindiSweep(siteDir, built.jobs, io);
}
