// Small JSON Schema walkers over action input and output schemas (api-contracts §10C). PURE.
import type { ActionSchema, JsonValue } from '../types';

type Obj = { readonly [key: string]: JsonValue };
const isObj = (v: JsonValue | undefined): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);

export function propertySchema(schema: ActionSchema, name: string): ActionSchema | undefined {
  const props = schema['properties'];
  const p = isObj(props) ? props[name] : undefined;
  return isObj(p) ? p : undefined;
}

/** Follow `segments` through `properties`; an array is entered through its `items`. */
export function resolvePath(schema: ActionSchema, segments: readonly string[]): ActionSchema | undefined {
  let at: ActionSchema | undefined = schema;
  for (const seg of segments) {
    if (at === undefined) return undefined;
    const items = at['items'];
    if (at['type'] === 'array' && isObj(items)) at = items;
    at = propertySchema(at, seg);
  }
  return at;
}

/**
 * Names of properties marked `"x-ss-kind": "price"` anywhere in an output schema (I8). With
 * `value`, only names that are present in it: an optional fee the quote does not carry is not owed.
 */
export function priceFieldsOf(schema: ActionSchema, value?: JsonValue): string[] {
  const found = new Set<string>();
  const walk = (s: Obj, v: JsonValue | undefined): void => {
    const items = s['items'];
    if (isObj(items)) {
      for (const el of Array.isArray(v) ? v : [undefined]) walk(items, el);
    }
    const props = s['properties'];
    if (!isObj(props)) return;
    for (const [name, sub] of Object.entries(props)) {
      if (!isObj(sub)) continue;
      const here = isObj(v) ? v[name] : undefined;
      const present = value === undefined || here !== undefined;
      if (present && sub['x-ss-kind'] === 'price') found.add(name);
      walk(sub, here);
    }
  };
  walk(schema, value);
  return [...found];
}
