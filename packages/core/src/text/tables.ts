// Copy tables after Ajv has checked their structure (compile/validate.ts): the checks JSON
// Schema cannot express (api-contracts §7: params length equals token count, boundTo required
// for action.* keys, no malformed tokens, money and commitment copy flagged `noModel`, D-92), then
// split `meta` from the keyed entries.
import type { CopyEntry, CopyKey, CopyTable, CopyTableFile, Effect, PlaceholderId, SsError } from '../types';
import { distinctTokenIds, hasStrayBrackets } from './placeholders';

export type TableResult =
  | { readonly ok: true; readonly table: CopyTable }
  | { readonly ok: false; readonly errors: readonly SsError[] };

const fault = (detail: string): SsError => ({ code: 'VALIDATION', detail, at: 'text.tables' });

/**
 * Keys under these prefixes are money or commitment copy: a model may never reword them (D-78,
 * D-92), because a swap of two same-kind tokens passes the token check but changes the meaning.
 */
export const NO_MODEL_PREFIXES = ['confirm.', 'consent.', 'review.', 'hold.'] as const;

export interface TableOptions {
  /** Effect level of each action name. A key bound to a write or irreversible action also needs `noModel`. */
  readonly effects?: ReadonlyMap<string, Effect>;
}

function mustBeNoModel(key: string, entry: CopyEntry, options: TableOptions): boolean {
  if (NO_MODEL_PREFIXES.some((p) => key.startsWith(p))) return true;
  const effect = entry.boundTo === undefined ? undefined : options.effects?.get(entry.boundTo);
  return effect === 'write' || effect === 'irreversible';
}

function entryFaults(key: string, entry: CopyEntry, options: TableOptions): SsError[] {
  const out: SsError[] = [];
  if (hasStrayBrackets(entry.text)) out.push(fault(`${key}: malformed placeholder token`));
  const want = distinctTokenIds(entry.text).length;
  const have = entry.params?.length ?? 0;
  if (want !== have) out.push(fault(`${key}: params length ${have}, token count ${want}`));
  if (key.startsWith('action.') && entry.boundTo === undefined) {
    out.push(fault(`${key}: action key needs boundTo`));
  }
  if (mustBeNoModel(key, entry, options) && entry.noModel !== true) {
    out.push(fault(`${key}: money or commitment copy needs noModel: true`));
  }
  return out;
}

export function buildCopyTable(file: CopyTableFile, options: TableOptions = {}): TableResult {
  const entries = new Map<CopyKey, CopyEntry>();
  const errors: SsError[] = [];
  for (const [key, value] of Object.entries(file)) {
    if (key === 'meta') continue;
    const entry = value as CopyEntry;
    errors.push(...entryFaults(key, entry, options));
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
