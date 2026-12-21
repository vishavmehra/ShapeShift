// Binding reads and value formatting for the renderer (api-contracts §5: the only binding roots
// are $data, $flow, $item, $hidden). PURE. Faults name a rule or a field, never a value (R6).
import type { BindingPath, Glossary, JsonValue, PlaceholderKind, SsError } from '../../types';
import { formatValue } from '../../text/format';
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

export interface DisplayEnv {
  readonly locale: string;
  readonly glossary: Glossary;
  readonly currencyOf: CurrencyOf;
}

/**
 * A bound value as text. Strings are shown as written, except a locked-term id (shown from the
 * glossary only, I4) and an ISO date (formatted for the locale). A price needs its currency.
 */
export function displayOf(v: JsonValue | undefined, leaf: string, env: DisplayEnv, price = false): string {
  if (typeof v === 'string') {
    if (env.glossary.locked[v as keyof Glossary['locked']] !== undefined) {
      return formatValue('T', v, env.locale, env.glossary) ?? fault(`no glossary text for ${leaf}`);
    }
    if (ISO_DATE.test(v)) return formatValue('D', { date: v }, env.locale, env.glossary) ?? fault(`bad date at ${leaf}`);
    return v;
  }
  if (typeof v === 'number') {
    const currency = env.currencyOf(leaf);
    if (price && currency === undefined) return fault(`price ${leaf} has no currency`);
    return formatValue('N', currency === undefined ? v : { money: v, currency }, env.locale, env.glossary) ?? fault(`bad number at ${leaf}`);
  }
  return fault(`nothing to show at ${leaf}`);
}
