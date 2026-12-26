// tools/lib/pre-freeze.mjs answers performance.md 9P from the perf results and the final-pass summary. These tests check the answers:
// a pass is met, a fail is not met, silence is never a pass, and the rows only a person can answer say so.
import { describe, expect, it } from 'vitest';
import { formatRows, preFreeze, resultsById } from '../lib/pre-freeze.mjs';

const ids = (n) => Array.from({ length: n }, (_, i) => `PF-${String(i + 1).padStart(2, '0')}`);
const pass = (id, extra = {}) => ({ id, status: 'pass', ...extra });
const allTen = ids(10).map((id) => pass(id));
const perfOf = (...extra) => ({ results: [...allTen, ...extra] });
const row = (rows, start) => rows.find((r) => r.item.startsWith(start));

describe('resultsById', () => {
  it('reads an array and an object keyed by id the same way', () => {
    const a = resultsById({ results: [pass('PF-01')] });
    const b = resultsById({ results: { x: pass('PF-01') } });
    expect([...a.keys()]).toEqual(['PF-01']);
    expect([...b.keys()]).toEqual(['PF-01']);
  });
  it('gives an empty map for no file', () => {
    expect(resultsById(null).size).toBe(0);
  });
});

describe('preFreeze', () => {
  it('has eight rows, and with no files nothing is met', () => {
    const rows = preFreeze({ perf: null, summary: null });
    expect(rows).toHaveLength(8);
    expect(rows.filter((r) => r.status === 'met')).toEqual([]);
  });
  it('is met when all of PF-01 to PF-10 have a result, not met when one is missing or not run', () => {
    expect(row(preFreeze({ perf: perfOf(), summary: null }), 'PF-01 to PF-10')?.status).toBe('met');
    const lacking = { results: allTen.filter((r) => r.id !== 'PF-06') };
    expect(row(preFreeze({ perf: lacking, summary: null }), 'PF-01 to PF-10')?.evidence).toContain('PF-06');
    const notRun = { results: allTen.map((r) => (r.id === 'PF-08' ? { id: 'PF-08', status: 'not-run' } : r)) };
    expect(row(preFreeze({ perf: notRun, summary: null }), 'PF-01 to PF-10')?.status).toBe('not-met');
  });
  it('takes the bundle, the long tasks and the layout shift from the result their spec wrote', () => {
    const ok = preFreeze({ perf: perfOf(pass('PF-13'), pass('PF-23-cls')), summary: null });
    expect(row(ok, 'No long task')?.status).toBe('met');
    expect(row(ok, 'CLS')?.status).toBe('met');
    const bad = preFreeze({ perf: perfOf({ id: 'PF-13', status: 'fail', p95: 1138, unit: 'ms' }), summary: null });
    expect(row(bad, 'No long task')?.status).toBe('not-met');
    expect(row(bad, 'No long task')?.evidence).toContain('1138');
    expect(row(bad, 'CLS')?.status).toBe('not-measured');
  });
  it('model downloads need both the voice suite and PF-11', () => {
    const green = { results: [{ id: 'voice-chromium', code: 0 }] };
    expect(row(preFreeze({ perf: perfOf(pass('PF-11')), summary: green }), 'Model downloads')?.status).toBe('met');
    expect(row(preFreeze({ perf: perfOf(pass('PF-11')), summary: null }), 'Model downloads')?.status).toBe('not-measured');
    expect(row(preFreeze({ perf: perfOf({ id: 'PF-11', status: 'fail' }), summary: green }), 'Model downloads')?.status).toBe('not-met');
    expect(row(preFreeze({ perf: perfOf(pass('PF-11')), summary: { results: [{ id: 'voice-chromium', code: 1 }] } }), 'Model downloads')?.status).toBe('not-met');
  });
  it('leaves the heap snapshot, the build time and the phone to a person, always', () => {
    const rows = preFreeze({ perf: perfOf(pass('PF-10'), pass('PF-11'), pass('PF-13'), pass('PF-23-cls')), summary: { results: [{ id: 'voice-chromium', code: 0 }] } });
    expect(rows.filter((r) => r.status === 'needs-person').map((r) => r.item.split(' ')[0])).toEqual(['Voice', 'Build', 'Production']);
  });
});

describe('formatRows', () => {
  it('counts each status in its first line and gives one line per row', () => {
    const rows = preFreeze({ perf: perfOf(), summary: null });
    const lines = formatRows(rows);
    expect(lines).toHaveLength(rows.length + 1);
    expect(lines[0]).toMatch(/2 met, 0 not met, 3 not measured, 3 need a person/);
  });
});
