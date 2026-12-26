// What a refusal says to the visitor, as copy keys only (B-071, CN-19). PURE.
// Two sources of refusal reach the one polite status region: the engine's own refused press (a field needs an
// answer) and a site action that ran and said no with a code (api-contracts §10D). The site's `reason.<CODE>` keys
// are written for the assistant and are never shown; the visitor hears `status.reason.<CODE>`, which has no tokens
// because no value is passed with it.

export type RefusalReason = 'required' | 'invalid';

/** The engine's lines for a refused press. Core copy, so every site has them. */
export const REFUSED_KEYS: Readonly<Record<RefusalReason, string>> = {
  required: 'status.refused.required',
  invalid: 'status.refused.invalid',
};

/**
 * The one line for a refused press, or null when nothing was refused. A missing answer comes first: it is the
 * one the visitor can fix at once. The list of fields is the error summary's job, so this never names one.
 */
export function refusalKey(problems: readonly { readonly reason: RefusalReason }[]): string | null {
  if (problems.length === 0) return null;
  return problems.some((p) => p.reason === 'required') ? REFUSED_KEYS.required : REFUSED_KEYS.invalid;
}

/** The visitor's line for a site's refusal code. */
export const statusReasonKey = (code: string): string => `status.reason.${code}`;

/** `reason.<CODE>` is assistant copy. A key with a further segment (`reason.DATE_FULL.none`) is a variant, not a code. */
const ASSISTANT = /^reason\.([A-Z][A-Z0-9_]*)$/;
/** The engine says this one itself (`status.declined`), so a site needs no line for it. */
const SAID_BY_ENGINE: ReadonlySet<string> = new Set(['DECLINED']);

/** Codes a site wrote assistant words for but no `status.reason.<CODE>` line, so the visitor would hear only "That did not work". */
export function codesWithoutStatus(keys: Iterable<string>): string[] {
  const all = new Set(keys);
  const missing: string[] = [];
  for (const key of all) {
    const code = ASSISTANT.exec(key)?.[1];
    if (code !== undefined && !SAID_BY_ENGINE.has(code) && !all.has(statusReasonKey(code))) missing.push(code);
  }
  return missing.sort();
}
