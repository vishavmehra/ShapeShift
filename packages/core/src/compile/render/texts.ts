// Copy keys and bindings to text, for the renderer. Every string a component shows leaves here:
// from `resolveCopy` (the only SafeText producer, I4) or from a bound data value (textContent only).
import type { BindingPath, CopyKey, CopyTable, Glossary, JsonValue, ModelText, PlanParams, SafeText, TextRef, VaultReader, VaultRef } from '../../types';
import { resolveCopy, entryFor } from '../../text/resolve';
import { primaryOf } from '../../text/fallback';
import { visible } from '../../text/visible';
import { tokenNames } from '../../text/tables';
import type { ParamValue } from '../../text/format';
import { isBindingPath, lastSegment } from '../plan-walk';
import type { Chrome } from './chrome';
import { slotOf, type ResolvedCopy } from './resolved-copy';
import { displayOf, fault, linesOf, paramOf, readBinding, walk } from './values';
import type { CurrencyOf, DataSource, Scope, ValueWord } from './values';

export interface RenderEnv {
  readonly copy: CopyTable;
  readonly glossary: Glossary;
  /** BCP-47 of the copy table, for example `en-IN`. */
  readonly locale: string;
  /** Prefer the `.plain` copy variants. */
  readonly plain?: boolean;
  readonly data: DataSource;
  readonly currencyOf: CurrencyOf;
  /** Reads a personal value for a `$vault.<field>` review line (D-111). Absent: such a line fails the render. */
  readonly vault?: VaultReader;
  /**
   * What the visitor has answered so far, by field, as the FlowStore holds it: a value, or a `{ $vault }`
   * pointer for a personal one (D-150). A field the plan binds starts with its answer (Back, a mode switch);
   * a pointer is opened with `vault`, for a text field only. Absent: every field starts empty.
   */
  readonly answers?: Readonly<Record<string, JsonValue | VaultRef>>;
  /** What the shell adds around the plan: "Step n of m", Undo, the Help footer (chrome.ts). Absent: none of them. */
  readonly chrome?: Chrome;
  /**
   * A model's rewording of a copy key, from the shell's cache. It is shown only if `resolveCopy` accepts it (the
   * placeholder fidelity check, I4); a refused one leaves the original copy and marks the text (`fellBack`). Absent: none.
   */
  readonly model?: (key: CopyKey) => ModelText | undefined;
  /** Words resolved ahead of time for keys with no placeholder (resolved-copy.ts, T-535). Read before resolving; a miss resolves and fills it. Absent: always resolve. */
  readonly resolved?: ResolvedCopy;
}

export interface KeyOptions {
  /** Node `params`: token id to the binding that fills it. */
  readonly params?: PlanParams | undefined;
  readonly scope?: Scope | undefined;
  /** Values the shell supplies by param name (for example the page number). */
  readonly extra?: Readonly<Record<string, ParamValue>> | undefined;
}

export interface Texts {
  key(key: CopyKey, options?: KeyOptions): SafeText;
  /** True once `key(k)` showed the ORIGINAL copy because a model wording was offered and refused (TD-45). */
  fellBack(key: CopyKey): boolean;
  /** The language of this key's text when it is not the screen's (an English stand-in for a missing key), else undefined (WCAG 3.1.2). */
  langOf(key: CopyKey): string | undefined;
  /** A copy key, or a bound data value as text. */
  ref(ref: TextRef, options?: KeyOptions): string;
  /** A bound data value as text; `price` demands a currency. */
  bound(path: BindingPath, scope: Scope, price?: boolean): string;
  /** A `$vault.<field>` as text, for a review line only (D-111). Faults naming the field, never a value. */
  vault(path: BindingPath): string;
  /** A bound data value as lines: one per item of a list of strings, else one (D-99). */
  boundLines(path: BindingPath, scope: Scope, price?: boolean): string[];
  /** A copy key (one line) or a bound data value, as lines. */
  refLines(ref: TextRef, options?: KeyOptions): string[];
}

export function makeTexts(env: RenderEnv): Texts {
  const plain = env.plain === true;
  /** Keys whose offered model wording was refused, so the original copy was shown. */
  const original = new Set<string>();

  const key: Texts['key'] = (k, o = {}) => {
    const entry = entryFor(env.copy, k, plain) ?? fault(`unknown copy key ${k}`);
    const scope = o.scope ?? {};
    const values: Record<string, ParamValue> = {};
    const names = tokenNames(entry);
    const model = env.model?.(k);
    // Words that take nothing from this screen and no model's wording are the same every time: read them from what was resolved ahead of time.
    const slot = env.resolved !== undefined && names.size === 0 && model === undefined ? slotOf(env.locale, plain, k) : undefined;
    const held = slot === undefined ? undefined : env.resolved?.get(slot);
    if (held !== undefined) return held;
    for (const [id, name] of names) {
      const extra = o.extra?.[name];
      const path = o.params?.[id];
      // A token is filled by the node's params, else (item copy) by the field of the item with that name.
      const json = path !== undefined ? readBinding(path, env.data, scope) : walk(scope.item, [name]);
      const value = extra ?? paramOf(id.charAt(0) as 'N' | 'D' | 'P' | 'T', json, path === undefined ? name : lastSegment(path), env.currencyOf);
      if (value === undefined) fault(`${k}: no value for ${name}`);
      else values[name] = value;
    }
    const r = resolveCopy(env.copy, k, { locale: env.locale, glossary: env.glossary, values, plain, ...(model === undefined ? {} : { model }) });
    if (!r.ok) return fault(r.error.detail);
    if (r.value.fellBack) original.add(k);
    if (slot !== undefined) env.resolved?.set(slot, r.value.text);
    return r.value.text;
  };

  // D-99: the words for a boolean or a missing value are engine copy, never JavaScript's.
  const display = { locale: env.locale, glossary: env.glossary, currencyOf: env.currencyOf, word: (k: ValueWord): string => key(k as CopyKey) };

  const bound: Texts['bound'] = (path, scope, price = false) =>
    displayOf(readBinding(path, env.data, scope), lastSegment(path), display, price);
  const boundLines: Texts['boundLines'] = (path, scope, price = false) =>
    linesOf(readBinding(path, env.data, scope), lastSegment(path), display, price);

  const vault: Texts['vault'] = (path) => {
    const field = lastSegment(path);
    const value = env.vault?.reveal(field);
    if (value === undefined || value === '') return fault(`no vault value for ${field}`);
    return visible(value); // as typed: no glossary or date formatting, no cut; hidden characters shown by code
  };

  return {
    key,
    fellBack: (k) => original.has(k),
    langOf: (k) => {
      const lang = entryFor(env.copy, k, plain)?.lang;
      return lang === undefined || primaryOf(lang) === primaryOf(env.locale) ? undefined : lang;
    },
    bound,
    boundLines,
    vault,
    ref: (ref, o = {}) => (isBindingPath(ref) ? bound(ref, o.scope ?? {}) : key(ref, o)),
    refLines: (ref, o = {}) => (isBindingPath(ref) ? boundLines(ref, o.scope ?? {}) : [key(ref, o)]),
  };
}
