// Small readers over the JSON Schemas of action contracts. PURE. Schemas come from sites, so every
// read checks the shape instead of trusting it.
export type Schema = Readonly<Record<string, unknown>>;

export const isSchema = (v: unknown): v is Schema => typeof v === 'object' && v !== null && !Array.isArray(v);

/** The schema of property `name`, or undefined. */
export const sub = (s: Schema | undefined, name: string): Schema | undefined => {
  const props = s?.['properties'];
  const v = isSchema(props) && Object.hasOwn(props, name) ? props[name] : undefined;
  return isSchema(v) ? v : undefined;
};

export const num = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);
