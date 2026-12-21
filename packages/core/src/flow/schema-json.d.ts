// `resolveJsonModule` is off in tsconfig.base.json, so JSON schemas are typed here. esbuild and
// Vitest bundle the JSON itself.
declare module '*.schema.json' {
  const schema: Record<string, unknown>;
  export = schema;
}
