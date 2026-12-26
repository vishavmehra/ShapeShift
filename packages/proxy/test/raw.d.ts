// Vite's `?raw` import: lets tests read .dev.vars.example and _routes.json as text without Node types.
declare module '*?raw' {
  const text: string;
  export default text;
}

// Vite's import.meta.glob, used only to list shipped files by name (test/shipped-tree.test.ts, test/routes-json.test.ts); no Node types needed.
interface ImportMeta {
  glob(pattern: string | string[]): Record<string, () => Promise<unknown>>;
  // Eager text read of files by path (test/byok-origins.test.ts): the values are the file contents.
  glob(pattern: string | string[], opts: { query: '?raw'; import: 'default'; eager: true }): Record<string, unknown>;
}
