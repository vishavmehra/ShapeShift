// The core tsconfig has `types: []` (no @types/node). global-setup.ts copies axe.min.js and the catalog CSS with
// these calls; the declarations merge with test/catalog/node-fs.d.ts.
declare module 'node:fs' {
  export function copyFileSync(from: string, to: string): void;
  export function readdirSync(path: string): string[];
  export function mkdirSync(path: string, options: { recursive: boolean }): void;
  export function rmSync(path: string, options: { recursive: boolean; force: boolean }): void;
}

// Playwright specs and global-setup read SS_AUDIT_* from the environment.
declare const process: { readonly env: Record<string, string | undefined> };
