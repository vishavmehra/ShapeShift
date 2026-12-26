// Sample answers for the actions of a site, made from their output schemas, so the browser audit can
// draw a screen that binds `$data.<action>.<field>`. Deterministic: no clock, no randomness. These
// are layout samples, not site data: the audit says the screen is sound for answers of this shape
// and size, nothing about a particular answer. No personal values (the vault is faked in the page).
// ponytail: a name ending in `At` is a timestamp; `pattern` and `format` beyond date and date-time are ignored (rendering never checks
// them); a site whose screens need a specific value can ship its own samples later.
import type { ActionContract, JsonValue } from '../../core/src/types';
import { SAMPLE_DATE, SAMPLE_DATE_TIME, SAMPLE_LIST_LENGTH, SAMPLE_PRICE } from './config';

type Obj = Readonly<Record<string, unknown>>;
const isObj = (x: unknown): x is Obj => typeof x === 'object' && x !== null && !Array.isArray(x);
const num = (x: unknown): number | undefined => (typeof x === 'number' && Number.isFinite(x) ? x : undefined);

/** The first type that is not null (`["string","null"]` samples as a string). */
function typeOf(schema: Obj): string | undefined {
  const t = schema['type'];
  if (Array.isArray(t)) return t.find((x): x is string => typeof x === 'string' && x !== 'null');
  return typeof t === 'string' ? t : undefined;
}

function sampleString(schema: Obj, name: string): string {
  const format = schema['format'];
  if (format === 'date') return SAMPLE_DATE;
  if (format === 'date-time' || /At$/.test(name)) return SAMPLE_DATE_TIME; // `expiresAt` and the like: a contract may say only "string"
  let text = `Sample ${name}`;
  const min = num(schema['minLength']);
  const max = num(schema['maxLength']);
  if (min !== undefined && text.length < min) text = text.padEnd(min, 'x');
  if (max !== undefined && text.length > max) text = text.slice(0, max);
  return text;
}

function sampleNumber(schema: Obj, integer: boolean): number {
  const min = num(schema['minimum']) ?? 0;
  const max = num(schema['maximum']);
  const wanted = schema['x-ss-kind'] === 'price' ? SAMPLE_PRICE : Math.max(min, 1);
  const value = Math.min(max ?? wanted, Math.max(min, wanted));
  return integer ? Math.round(value) : value;
}

export function sampleOf(schema: unknown, name = 'value'): JsonValue {
  if (!isObj(schema)) return null;
  if ('const' in schema) return schema['const'] as JsonValue;
  const choices = schema['enum'];
  if (Array.isArray(choices) && choices.length > 0) return choices[0] as JsonValue;
  switch (typeOf(schema)) {
    case 'string':
      return sampleString(schema, name);
    case 'integer':
      return sampleNumber(schema, true);
    case 'number':
      return sampleNumber(schema, false);
    case 'boolean':
      return true;
    case 'array': {
      const length = Math.min(SAMPLE_LIST_LENGTH, num(schema['maxItems']) ?? SAMPLE_LIST_LENGTH);
      return Array.from({ length }, (_, i) => sampleOf(schema['items'], `${name} ${i + 1}`));
    }
    case 'object': {
      const props = isObj(schema['properties']) ? schema['properties'] : {};
      return Object.fromEntries(Object.entries(props).map(([key, sub]) => [key, sampleOf(sub, key)]));
    }
    default:
      return null;
  }
}

/** Action name to a sample of its output; actions without an output schema have no sample. */
export function sampleData(contracts: readonly ActionContract[]): Record<string, JsonValue> {
  return Object.fromEntries(contracts.flatMap((c) => (c.outputSchema === undefined ? [] : [[c.name, sampleOf(c.outputSchema)] as const])));
}
