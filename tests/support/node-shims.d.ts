// The repo has no @types/node (R8: adding one needs a dependencies.md row). These declare only
// the handful of Node members the e2e support code uses, so `tsc -p tests` stays strict.
declare module 'node:fs' {
  export function readFileSync(path: string | URL, encoding: 'utf8'): string;
  export function writeFileSync(path: string, data: string): void;
  export function mkdirSync(path: string, options: { recursive: true }): void;
  export function existsSync(path: string | URL): boolean;
  export function readdirSync(path: URL, options: { recursive: true }): string[];
}
declare module 'node:child_process' {
  export function spawnSync(
    command: string,
    args: string[],
    options: { encoding: 'utf8'; cwd?: URL; env?: Record<string, string | undefined>; timeout?: number },
  ): { status: number | null; stdout: string; stderr: string };
}
declare module 'node:module' {
  export function createRequire(url: string): { resolve(id: string): string };
}
declare const process: { env: Record<string, string | undefined> };
interface ImportMeta {
  url: string;
}
