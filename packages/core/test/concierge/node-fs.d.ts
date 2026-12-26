// The core tsconfig has `types: []` (no @types/node). guard.test.ts lists the concierge folder; the other fs function
// the catalog tests need is declared in ../catalog/node-fs.d.ts, and ambient module declarations merge.
declare module 'node:fs' {
  export function readdirSync(path: URL): string[];
}
