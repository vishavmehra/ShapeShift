// `shapeshift copy <site> --locale plain|hi [--dry-run]`: draft the site's plain-English or Hindi copy with ss-writer at
// build time (content.md 4, models.md 11D). It reads copy/en.json (and copy/hi.json for Hindi), sends only the keys a model
// may draft, and writes a DRAFT table beside the real ones (copy/plain.draft.json, copy/hi.draft.json). It never edits a
// live table: a person reads every string, sets reviewedBy and reviewedOn, and merges it (content.md 4 steps 4 to 6).
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { CopyEntry, Glossary } from '../../core/src/types';
import { EXIT } from './config';
import { isWriterLocale, WRITER } from './copy-config';
import { httpClient } from './copy-client';
import { writeCopy, selectKeys } from './copy-writer';
import type { WriterClient } from './copy-writer';
import { CliError } from './errors';
import { writeJson } from './files';
import { COPY_MSG } from './messages-copy';
import { cliFile, readJson } from './site-files';
import type { Io } from './cli';

export interface CopyOptions {
  readonly locale: string | undefined;
  readonly dryRun: boolean;
}

/** The copy table of a file as keyed entries (meta set aside). */
function entriesOf(file: Readonly<Record<string, unknown>>): Map<string, CopyEntry> {
  return new Map(Object.entries(file).filter(([k]) => k !== 'meta').map(([k, v]) => [k, v as CopyEntry] as const));
}

const readTable = (path: string): Record<string, unknown> => JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown>;

export async function copy(siteDir: string, options: CopyOptions, env: Readonly<Record<string, string | undefined>>, io: Io, client?: WriterClient): Promise<number> {
  if (options.locale === undefined || !isWriterLocale(options.locale)) throw new CliError(COPY_MSG.needLocale);
  const locale = options.locale;
  const english = join(siteDir, 'copy', 'en.json');
  if (!existsSync(english)) throw new CliError(COPY_MSG.noSource('copy/en.json'));
  const glossary = readJson(join(siteDir, 'glossary.json'), 'glossary.json') as Glossary;
  const source = entriesOf(readTable(english));
  const hindi = join(siteDir, 'copy', 'hi.json');
  // Plain: the English table itself says which `.plain` variants exist. Hindi: what the Hindi table already has (nothing, with no file).
  const existing = new Set<string>(locale === 'hi' ? (existsSync(hindi) ? entriesOf(readTable(hindi)).keys() : []) : source.keys());
  const chosen = selectKeys(locale, source, existing);
  if (chosen.human.length > 0) io.out(COPY_MSG.humanOnlyKeys(chosen.human.length, chosen.human.join(', ')));
  if (chosen.send.length === 0) {
    io.out(COPY_MSG.nothing(locale));
    return EXIT.ok;
  }
  io.out(COPY_MSG.plan(locale, chosen.send.length, Math.ceil(chosen.send.length / WRITER.batchKeys)));
  if (options.dryRun) {
    io.out([...chosen.send.map(COPY_MSG.eligible), COPY_MSG.dryRun].join('\n'));
    return EXIT.ok;
  }
  const system = readFileSync(cliFile(WRITER.locales[locale].prompt), 'utf8');
  const outcome = await writeCopy({ locale, system, source, keys: chosen.send, glossary, client: client ?? httpClient(env) });
  const file = WRITER.locales[locale].file;
  const tag = WRITER.locales[locale].tag ?? (readTable(english)['meta'] as { locale?: string } | undefined)?.locale ?? 'en';
  const count = Object.keys(outcome.drafts).length;
  if (count > 0) writeJson(join(siteDir, file), { meta: { locale: tag, version: 1, reviewedBy: WRITER.pending }, ...outcome.drafts });
  io.out(
    [
      ...(count > 0 ? [COPY_MSG.wrote(count, file)] : []),
      ...outcome.needsHuman.map((n) => COPY_MSG.needsHuman(n.key, n.why)),
      ...outcome.warnings.map((n) => COPY_MSG.warning(n.key, n.why)),
      COPY_MSG.summary(count, outcome.needsHuman.length, outcome.warnings.length, outcome.requests),
      ...(count > 0 ? [COPY_MSG.review] : []),
    ].join('\n'),
  );
  return EXIT.ok;
}
