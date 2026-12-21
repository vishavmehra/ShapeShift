// Vite's `?raw` import: lets tests read .dev.vars.example and _routes.json as text without Node types.
declare module '*?raw' {
  const text: string;
  export default text;
}
