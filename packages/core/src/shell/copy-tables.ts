// One copy table per language of the visitor (B11, D-163 era Hindi): the site's own table is the base, and each
// other language's file is laid OVER it, so a key with no translation shows the base wording and never a key.
// A language whose merged table does not build (a commitment key without `noModel`...) is left out: the base stands.
// PURE. The same function builds the tables for the shell (prepare.ts) and for the surface that draws (glue).
import { withEnglishFallback } from '../text/fallback';
import { buildCopyTable, type TableOptions } from '../text/tables';
import type { CopyTable, CopyTableFile, SsError } from '../types';

export interface CopyTables {
  /** The table for a locale such as `hi-IN`: its language's, else the base. */
  for(locale: string): CopyTable;
  /** The same as a file (meta and keys), for the catalog's own words (`setCatalogCopy`). */
  fileFor(locale: string): CopyTableFile;
  /** Languages that have a table of their own. */
  readonly languages: readonly string[];
  /** How many keys the locale's language lacks, so the base wording stands in (F-04). A count only: never a key or a word (R6). 0 for the base. */
  missing(locale: string): number;
}

export type CopyTablesResult = ({ readonly ok: true } & CopyTables) | { readonly ok: false; readonly errors: readonly SsError[] };

const languageOf = (locale: string): string => (locale.split(/[-_]/u)[0] ?? '').toLowerCase();

export function buildCopyTables(base: CopyTableFile, others: Readonly<Record<string, CopyTableFile>> = {}, options: TableOptions = {}): CopyTablesResult {
  const built = buildCopyTable(base, options);
  if (!built.ok) return built;
  const own = new Map<string, { readonly table: CopyTable; readonly file: CopyTableFile; readonly missing: number }>();
  for (const [language, file] of Object.entries(others)) {
    const merged = { ...base, ...file } as CopyTableFile; // the language's own `meta` wins, then its keys over the base's
    if (languageOf(merged.meta.locale) !== language.toLowerCase()) continue; // a file that is not in the language it is filed under is not used
    const table = buildCopyTable(merged, options);
    if (!table.ok) continue;
    // The stand-in wording is marked with its own language (WCAG 3.1.2), and the keys it stands in for are counted.
    const mine = new Map([...table.table.entries].filter(([key]) => Object.hasOwn(file, key)));
    const { table: tagged, missing } = withEnglishFallback(built.table, { meta: table.table.meta, entries: mine });
    own.set(language.toLowerCase(), { table: tagged, file: merged, missing });
  }
  return {
    ok: true,
    for: (locale) => own.get(languageOf(locale))?.table ?? built.table,
    fileFor: (locale) => own.get(languageOf(locale))?.file ?? base,
    languages: [...own.keys()],
    missing: (locale) => own.get(languageOf(locale))?.missing ?? 0,
  };
}
