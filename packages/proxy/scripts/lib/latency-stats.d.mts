export function percentile(sorted: readonly number[], p: number): number | null;
export function summarise(values: readonly number[]): { n: number; p50: number; p95: number; max: number } | null;
export function budgetVerdict(
  tokensIn: readonly number[],
  range: readonly [number, number],
): { n: number; min: number; median: number; max: number; inside: number } | null;
export function tableRow(label: string, firstToken: readonly number[], full: readonly number[], date: string): string;
