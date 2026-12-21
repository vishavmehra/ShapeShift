// The core tsconfig has `types: []` (no @types/node). global-setup.ts copies axe.min.js with
// these three calls; the declarations merge with test/catalog/node-fs.d.ts.
declare module 'node:fs' {
  export function copyFileSync(from: string, to: string): void;
  export function mkdirSync(path: string, options: { recursive: boolean }): void;
  export function rmSync(path: string, options: { recursive: boolean; force: boolean }): void;
}
