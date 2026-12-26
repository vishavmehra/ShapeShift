// The repo has no @types/node (R8). PF-10 reads the engine bundle as bytes and gzips it; tests/support/node-shims.d.ts
// declares only the text overload of readFileSync, so the byte overload and node:zlib are declared here.
declare module 'node:fs' {
  export function readFileSync(path: string | URL): Uint8Array;
}
declare module 'node:zlib' {
  export function gzipSync(data: Uint8Array, options?: { level?: number }): Uint8Array;
}
declare module 'node:os' {
  export function cpus(): readonly { times: { user: number; nice: number; sys: number; idle: number; irq: number } }[];
  export function platform(): string;
}
declare module 'node:child_process' {
  export function spawn(command: string, args: string[], options: { stdio: 'ignore' }): { kill(): boolean };
}
