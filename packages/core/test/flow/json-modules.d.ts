// Tests read the hotel flow and contracts straight from the site folder (resolveJsonModule is off).
declare module '*/shapeshift-flows.json' {
  const flows: unknown;
  export = flows;
}
declare module '*/contracts.js' {
  export const contracts: Record<
    string,
    {
      effect: 'read' | 'write' | 'irreversible';
      inputSchema: Record<string, never>;
      outputSchema?: Record<string, never>;
      slyReads?: string[];
    }
  >;
}
