// The core tsconfig has `types: []` (no @types/node), so each test that reads the disk declares the few calls it makes (see the
// other test/**/node-*.d.ts shims; they merge). fixture-dist.test.ts reads the Playwright global-setup files of the suites.
declare module 'node:path' {
  export const sep: string;
  export function dirname(path: string): string;
  export function isAbsolute(path: string): boolean;
  export function relative(from: string, to: string): string;
  export function resolve(...parts: string[]): string;
}
declare module 'node:fs' {
  export function readdirSync(path: string, options: { recursive: boolean; encoding: 'utf8' }): string[];
  export function statSync(path: string): { isDirectory(): boolean };
}
