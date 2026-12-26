// Binding reads and value formatting for the renderer (api-contracts §5: the only binding roots
// are $data, $flow, $item, $hidden). PURE. Faults name a rule or a field, never a value (R6).
import type { BindingPath, Glossary, JsonValue, PlaceholderKind, SsError } from '../../types';
import { formatValue } from '../../text/format';
import { visible } from '../../text/visible';
import type { ParamValue } from '../../text/format';

/** The slice of DataStore the renderer reads. */
export interface DataSource {
  at(path: string): JsonValue | undefined;
  find(name: string): JsonValue | undefined;
}

/** What `$item` and `$hidden` mean at one point of the plan. */
export interface Scope {
  readonly item?: JsonValue;
  readonly hidden?: number;
}

/** Thrown inside the renderer, caught once at the top of `renderPlan`. */
export class RenderFault extends Error {
  readonly detail: string;
  constructor(detail: string) {
    super(detail);
    this.detail = detail;
  }
}
export const fault = (detail: string): never => {
  throw new RenderFault(detail);
};
export const faultError = (detail: string): SsError => ({ code: 'VALIDATION', detail, at: 'compile.render' });

const isObject = (v: JsonValue | undefined): v is { readonly [key: string]: JsonValue } =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

/** One step into a JSON value: an own property of an object, or an index of an array. */
function step(v: JsonValue | undefined, key: string): JsonValue | undefined {
  if (Array.isArray(v)) return /^\d+$/.test(key) ? (v as readonly JsonValue[])[Number(key)] : undefined;
  return isObject(v) && Object.hasOwn(v, key) ? v[key] : undefined;
}
export const walk = (root: JsonValue | undefined, keys: readonly string[]): JsonValue | undefined =>
  keys.reduce<JsonValue | undefined>(step, root);

export function readBinding(path: BindingPath, data: DataSource, scope: Scope): JsonValue | undefined {
  const [root, ...rest] = path.split('.');
  if (root === '$data') return data.at(rest.join('.'));
  if (root === '$item') return walk(scope.item, rest);
  if (root === '$hidden') return rest.join('.') === 'count' ? scope.hidden : undefined;
  // D-111: a personal value is read by `Texts.vault` for a review line, and by nothing else.
  if (root === '$vault') return fault('a vault value is shown only in a review line');
  return undefined; // $flow paths are actions, not values
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const ISO_DATE_TIME = /^\d{4}-\d{2}-\d{2}T/;
const ISO_TIME = /^\d{2}:\d{2}$/;

/** Currency code of a price field by leaf name (`x-ss-kind: price`), or undefined for other numbers. */
export type CurrencyOf = (leaf: string) => string | undefined;

/** A data value as the value for one placeholder token; undefined when it does not fit the kind. */
export function paramOf(kind: PlaceholderKind, v: JsonValue | undefined, leaf: string, currencyOf: CurrencyOf): ParamValue | undefined {
  if (kind === 'N' && typeof v === 'number') {
    const currency = currencyOf(leaf);
    return currency === undefined ? v : { money: v, currency };
  }
  if (kind === 'D' && typeof v === 'string') {
    if (ISO_DATE_TIME.test(v)) return { dateTime: v };
    if (ISO_DATE.test(v)) return { date: v };
    if (ISO_TIME.test(v)) return { time: v };
    return undefined;
  }
  return (kind === 'P' || kind === 'T') && typeof v === 'string' ? v : undefined;
}

/** Engine copy keys for a value that is not text (D-99): never the words true, false or undefined. */
export type ValueWord = 'value.yes' | 'value.no' | 'value.none';

export interface DisplayEnv {
  readonly locale: string;
  readonly glossary: Glossary;
  readonly currencyOf: CurrencyOf;
  /** Resolved engine copy for a `ValueWord`. */
  readonly word: (key: ValueWord) => string;
}

/**
 * The locked term a string stands for: its id (own keys only: a value like "toString" is text, not a term), or text
 * that EXACTLY equals a term's English wording. A site backend answers the English wording (agents read that data),
 * so a Hindi screen maps it back to the id and shows the Hindi column (content.md 10A, B13-F10). Exact only: no
 * trimming, no case folding, no fuzzy match, so text that is merely like a term is shown as written.
 */
export function lockedTermOf(glossary: Glossary, v: string): string | undefined {
  if (Object.hasOwn(glossary.locked, v)) return v;
  return Object.entries(glossary.locked).find(([, strings]) => strings.en === v)?.[0];
}

/**
 * A bound value as one line of text (D-99). Strings are shown as written (a control or format
 * character is shown by its code, never hidden), except a locked-term id or its exact English wording
 * (shown from the glossary only, I4) and an ISO date (formatted for the locale). A boolean is
 * Yes or No, an absent or null value is "Not stated", and a price needs a number and its
 * currency. Any other shape (an object, a list) is a fault that names the field.
 */
export function displayOf(v: JsonValue | undefined, leaf: string, env: DisplayEnv, price = false): string {
  if (price && typeof v !== 'number') return fault(`price ${leaf} is not a number`);
  if (typeof v === 'string') {
    const term = lockedTermOf(env.glossary, v);
    if (term !== undefined) return formatValue('T', term, env.locale, env.glossary) ?? fault(`no glossary text for ${leaf}`);
    if (ISO_DATE.test(v)) return formatValue('D', { date: v }, env.locale, env.glossary) ?? fault(`bad date at ${leaf}`);
    return visible(v); // shown as written, so nothing in it may be invisible (S3, D-78)
  }
  if (typeof v === 'number') {
    const currency = env.currencyOf(leaf);
    if (price && currency === undefined) return fault(`price ${leaf} has no currency`);
    return formatValue('N', currency === undefined ? v : { money: v, currency }, env.locale, env.glossary) ?? fault(`bad number at ${leaf}`);
  }
  if (typeof v === 'boolean') return env.word(v ? 'value.yes' : 'value.no');
  if (v === undefined || v === null) return env.word('value.none');
  return fault(`nothing to show at ${leaf}`);
}

/**
 * A bound value as lines (D-99): a list of strings is one line per item, each through the same
 * path as a single string; an empty list is "Not stated"; anything else is the one line of
 * `displayOf`. A list of anything but strings is a fault that names the field.
 */
export function linesOf(v: JsonValue | undefined, leaf: string, env: DisplayEnv, price = false): string[] {
  if (!Array.isArray(v) || price) return [displayOf(v, leaf, env, price)];
  const items = v as readonly JsonValue[];
  if (items.length === 0) return [env.word('value.none')];
  return items.map((item) => (typeof item === 'string' ? displayOf(item, leaf, env) : fault(`nothing to show at ${leaf}`)));
}
