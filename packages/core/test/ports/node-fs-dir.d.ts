// Merges with test/catalog/node-fs.d.ts (the core tsconfig has `types: []`, no @types/node).
// The privacy test lists the port source files with this one function.
declare module 'node:fs' {
  export function readdirSync(path: URL): string[];
}
