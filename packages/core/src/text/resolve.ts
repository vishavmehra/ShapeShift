// Copy key to SafeText (architecture.md §3: `text/resolve`). The only function that returns
// SafeText, so the only way text reaches a component (invariant I4, R4). Model text may be
// offered as a replacement wording for a key; it is used only if it passes the fidelity check,
// otherwise the original copy is used ("On failure: original text", technical-doc §5.6).
import type { CopyEntry, CopyKey, CopyTable, Glossary, ModelText, SafeText, SsError } from '../types';
import { checkFidelity } from './fidelity';
import { formatValue, type ParamValue } from './format';
import { unwrapModelText } from './model-text';
import { distinctTokenIds, mapTokens } from './placeholders';
import { tokenNames } from './tables';

export interface ResolveContext {
  /** BCP-47, for example `hi-IN`. */
  readonly locale: string;
  readonly glossary: Glossary;
  /** Values by the names in `entry.params`. */
  readonly values: Readonly<Record<string, ParamValue>>;
  /** Prefer the `<key>.plain` variant when one exists. */
  readonly plain?: boolean;
  /** A rewording of this key; used only if it passes `checkFidelity`. */
  readonly model?: ModelText;
}

export interface Resolved {
  readonly text: SafeText;
  readonly usedModel: boolean;
  /** A model wording was offered and rejected; the original copy was used. */
  readonly fellBack: boolean;
}

export type ResolveResult =
  | { readonly ok: true; readonly value: Resolved }
  | { readonly ok: false; readonly error: SsError };

const fail = (detail: string): ResolveResult => ({
  ok: false,
  error: { code: 'VALIDATION', detail, at: 'text.resolve' },
});

/** The entry resolveCopy would use: the `.plain` variant when asked for and present, else the key's own. */
export function entryFor(table: CopyTable, key: CopyKey, plain: boolean): CopyEntry | undefined {
  return (plain ? table.entries.get(`${key}.plain` as CopyKey) : undefined) ?? table.entries.get(key);
}

export function resolveCopy(table: CopyTable, key: CopyKey, ctx: ResolveContext): ResolveResult {
  const entry = entryFor(table, key, ctx.plain === true);
  if (entry === undefined) return fail(`unknown copy key ${key}`);

  let template = entry.text;
  let usedModel = false;
  let fellBack = false;
  // noModel (D-78): money and commitment copy never takes model text, on the key or its base key.
  const noModel = entry.noModel === true || table.entries.get(key)?.noModel === true;
  if (ctx.model !== undefined && noModel) {
    fellBack = true;
  } else if (ctx.model !== undefined) {
    const raw = unwrapModelText(ctx.model);
    if (raw !== undefined && checkFidelity(entry.text, raw, ctx.glossary).ok) {
      template = raw;
      usedModel = true;
    } else {
      fellBack = true;
    }
  }

  const names = tokenNames(entry);
  const filled = new Map<string, string>();
  for (const id of distinctTokenIds(template)) {
    const name = names.get(id);
    if (name === undefined) return fail(`${key}: no param for ${id}`);
    const text = formatValue(id.charAt(0) as 'N' | 'D' | 'P' | 'T', ctx.values[name], ctx.locale, ctx.glossary);
    if (text === null) return fail(`${key}: bad value for param ${name}`);
    filled.set(id, text);
  }
  const out = mapTokens(template, (id) => filled.get(id) ?? '');
  return { ok: true, value: { text: out as SafeText, usedModel, fellBack } };
}
