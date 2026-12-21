// Element names of a loaded catalog version (I1), read from catalog.schema.json's node list.
export function catalogAllowlist(catalogSchema: unknown): ReadonlySet<string> {
  const defs = (catalogSchema as { $defs?: { node?: { oneOf?: { $ref?: string }[] } } }).$defs;
  const refs = defs?.node?.oneOf ?? [];
  return new Set(refs.flatMap((r) => (typeof r.$ref === 'string' ? [r.$ref.replace('#/$defs/', '')] : [])));
}
