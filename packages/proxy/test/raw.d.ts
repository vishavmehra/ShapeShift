// Vite's `?raw` import: lets tests read .dev.vars.example and _routes.json as text without Node types.
declare module '*?raw' {
  const text: string;
  export default text;
}

// Vite's import.meta.glob, used only to list shipped files by name (test/shipped-tree.test.ts); no Node types needed.
interface ImportMeta {
  glob(pattern: string): Record<string, () => Promise<unknown>>;
}
