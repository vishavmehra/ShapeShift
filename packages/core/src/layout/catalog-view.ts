// Which ss-* components the loaded catalog offers, read from catalog.schema.json. Pure: the
// caller parses the JSON (the compiler already does, for Ajv). Unknown or malformed schema gives
// an empty set, so the solver reports "no component" instead of guessing.
import type { ComponentName } from '../types';
import type { CatalogView } from './spec';

const isRecord = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null;
const isComponent = (x: unknown): x is ComponentName => typeof x === 'string' && x.startsWith('ss-');

export function catalogViewFromSchema(schema: unknown): CatalogView {
  const defs = isRecord(schema) && isRecord(schema['$defs']) ? schema['$defs'] : {};
  const components = new Set<ComponentName>();
  for (const def of Object.values(defs)) {
    const props = isRecord(def) && isRecord(def['properties']) ? def['properties'] : undefined;
    const c = props !== undefined && isRecord(props['c']) ? props['c']['const'] : undefined;
    if (isComponent(c)) components.add(c);
  }
  const v = isRecord(defs['catalogVersion']) ? defs['catalogVersion']['const'] : undefined;
  const version = typeof v === 'string' ? v : '';
  return { version, major: version.split('.')[0] ?? '', components };
}
