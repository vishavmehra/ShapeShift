// Copy tables after Ajv has checked their structure (compile/validate.ts): the checks JSON
// Schema cannot express (api-contracts §7: params length equals token count, boundTo required
// for action.* keys, no malformed tokens), then split `meta` from the keyed entries.
import type { CopyEntry, CopyKey, CopyTable, CopyTableFile, PlaceholderId, SsError } from '../types';
import { distinctTokenIds, hasStrayBrackets } from './placeholders';

export type TableResult =
  | { readonly ok: true; readonly table: CopyTable }
  | { readonly ok: false; readonly errors: readonly SsError[] };

const fault = (detail: string): SsError => ({ code: 'VALIDATION', detail, at: 'text.tables' });

function entryFaults(key: string, entry: CopyEntry): SsError[] {
  const out: SsError[] = [];
  if (hasStrayBrackets(entry.text)) out.push(fault(`${key}: malformed placeholder token`));
  const want = distinctTokenIds(entry.text).length;
  const have = entry.params?.length ?? 0;
  if (want !== have) out.push(fault(`${key}: params length ${have}, token count ${want}`));
  if (key.startsWith('action.') && entry.boundTo === undefined) {
    out.push(fault(`${key}: action key needs boundTo`));
  }
  return out;
}

export function buildCopyTable(file: CopyTableFile): TableResult {
  const entries = new Map<CopyKey, CopyEntry>();
  const errors: SsError[] = [];
  for (const [key, value] of Object.entries(file)) {
    if (key === 'meta') continue;
    const entry = value as CopyEntry;
    errors.push(...entryFaults(key, entry));
    entries.set(key as CopyKey, entry);
  }
  return errors.length > 0 ? { ok: false, errors } : { ok: true, table: { meta: file.meta, entries } };
}

/** Keys of `base` that `other` lacks: the completeness rule of content.md §3.3. */
export function missingKeys(base: CopyTable, other: CopyTable): CopyKey[] {
  return [...base.entries.keys()].filter((k) => !other.entries.has(k));
}

/** Token id to the param name that fills it: the i-th distinct token takes `params[i]`. */
export function tokenNames(entry: CopyEntry): ReadonlyMap<PlaceholderId, string> {
  const names = entry.params ?? [];
  return new Map(
    distinctTokenIds(entry.text).flatMap((id, i) => {
      const name = names[i];
      return name === undefined ? [] : [[id, name] as const];
    }),
  );
}
