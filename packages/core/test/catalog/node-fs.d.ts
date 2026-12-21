// The core tsconfig has `types: []` (no @types/node). The Vitest files read tokens.css and the
// schema from disk with this one function; Vitest 4 replaces CSS imports (even `?raw`) with an
// empty string, so fs is the reliable route. Merges harmlessly if @types/node is added later.
declare module 'node:fs' {
  export function readFileSync(path: URL, encoding: 'utf8'): string;
}
