// T-723: the pure helpers of scripts/measure-latency.mjs (the measuring itself needs real provider calls and is run by the user).
import { describe, expect, it } from 'vitest';
import script from '../scripts/measure-latency.mjs?raw';
import { budgetVerdict, percentile, summarise, tableRow } from '../scripts/lib/latency-stats.mjs';
import { BUDGETS } from '../src/config';

describe('percentile and summarise (nearest rank)', () => {
  it('p50 and p95 of known lists', () => {
    expect(percentile([10, 20, 30, 40, 50, 60, 70, 80, 90, 100], 50)).toBe(50);
    expect(percentile([10, 20, 30, 40, 50, 60, 70, 80, 90, 100], 95)).toBe(100);
    expect(percentile(Array.from({ length: 100 }, (_, i) => i + 1), 95)).toBe(95);
    expect(percentile([7], 95)).toBe(7);
  });

  it('sorts its input, never mutates it, and says nothing for no samples', () => {
    const v = [30, 10, 20];
    expect(summarise(v)).toEqual({ n: 3, p50: 20, p95: 30, max: 30 });
    expect(v).toEqual([30, 10, 20]);
    expect(summarise([])).toBeNull();
    expect(percentile([], 50)).toBeNull();
  });
});

describe('budgetVerdict and tableRow', () => {
  it('counts the calls inside the prompt budget, edges included', () => {
    expect(budgetVerdict([1_499, 1_500, 2_000, 3_000, 3_001], [1_500, 3_000])).toEqual({ n: 5, min: 1_499, median: 2_000, max: 3_001, inside: 3 });
    expect(budgetVerdict([], [1_500, 3_000])).toBeNull();
  });

  it('the table row has the four documented columns, shows n, and flags a p95 that is only the maximum', () => {
    const row = tableRow('ss-concierge Nebius', [900, 1_100, 1_000], [1_500, 1_800, 1_600], '2026-12-22');
    expect(row).toBe('| ss-concierge Nebius | 1000 ms (n=3, so p95 is the maximum) | 1100 ms | 1800 ms | 2026-12-22 |');
    expect(tableRow('x', Array.from({ length: 20 }, (_, i) => i), [], 'd')).toBe('| x | 9 ms (n=20) | 18 ms | not measured | d |');
    expect(tableRow('x', [], [], 'd')).toBe('| x | not measured | not measured | not measured | d |');
  });
});

describe('the script names the same budget as config.ts, and refuses to spend a deployed cap by accident', () => {
  it('prompt budget numbers equal BUDGETS', () => {
    const m = /PROMPT_TOKENS = \[(\d+), (\d+)\]/.exec(script);
    expect([Number(m?.[1]), Number(m?.[2])]).toEqual([...BUDGETS.conciergePromptTokens]);
  });

  it('a non-local base needs --allow-remote, and nothing is printed from a prompt or an answer', () => {
    expect(script).toContain("--allow-remote");
    expect(script).toMatch(/\(localhost\|127\\\.0\\\.0\\\.1\)/);
    expect(script).not.toMatch(/console\.log\([^)]*(content|delta\.content|text\b)/);
  });
});
