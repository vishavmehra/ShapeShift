// The core tsconfig has `types: []` (no @types/node). The locale-completeness and site-glossary tests read the
// copy folders and glossary files of the real sites from disk and build a throwaway folder; these are the only
// calls they make. Merges with the other test/**/node-fs*.d.ts shims.
declare module 'node:fs' {
  export interface Dirent {
    readonly name: string;
    isDirectory(): boolean;
  }
  export function existsSync(path: string | URL): boolean;
  export function readdirSync(path: URL, options: { withFileTypes: true }): Dirent[];
  export function readFileSync(path: string, encoding: 'utf8'): string;
  export function mkdtempSync(prefix: string): string;
  export function writeFileSync(path: string, data: string): void;
}
declare module 'node:os' {
  export function tmpdir(): string;
}
declare module 'node:path' {
  export function join(...parts: string[]): string;
}
declare module 'node:url' {
  export function fileURLToPath(url: URL): string;
}
