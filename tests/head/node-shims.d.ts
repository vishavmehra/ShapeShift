// The two Node functions global-setup.ts needs beyond tests/support/node-shims.d.ts. Ambient module
// declarations merge, so this adds to that file instead of replacing it.
declare module 'node:fs' {
  export function rmSync(path: string, options: { recursive: true; force: true }): void;
}
