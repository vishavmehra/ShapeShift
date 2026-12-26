// The repo has no @types/node (R8). tests/support/node-shims.d.ts declares node:fs, node:child_process,
// node:module and `process.env`; these two modules are the only others the screen-reader specs use.
declare module 'node:url' {
  export function fileURLToPath(url: string | URL): string;
}
declare module 'node:os' {
  export function platform(): string;
}
