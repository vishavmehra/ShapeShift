/**
 * T-442 (performance.md §9.1; architecture.md §13): the audit gate emits the span `ss.audit` with `planHash` (a full 64-digit hash) and `violations`
 * (a count), and the bus adds the duration. The name and its two fields are registered (packages/core/src/obs/spans.ts, test/obs/spans.test.ts); the
 * emitting is not built: nothing calls `spans.start('ss.audit')` (grep, 2026-12-25), so every shaped screen is audited with no span.
 * test.fixme until the ports agent adds the call in the audit step of the shell (shell/site-mode.ts around the surface's `show`, or the surface's gate).
 * Chromium only: the trace is the runtime's own `window.__nsweb.trace`, the same in every engine.
 */
import { expect, test } from '@playwright/test';
import { driveTo, openInMode, watchModel } from '../support/gate';

test.skip(({ browserName }) => browserName !== 'chromium', 'one engine: the span is made by the same code in all three');
test.describe.configure({ timeout: 120_000 });

interface TraceEvent {
  phase: string;
  kind?: string;
  planHash?: unknown;
  violations?: unknown;
  durationMs?: unknown;
}

test.fixme('every audited screen leaves an ss.audit span with a full plan hash, a violation count and a duration', async ({ page }) => {
  // VERIFY IN RUNTIME: window.__nsweb.trace.export() returns { events: [{ phase: 'start' | 'end' | 'note', kind, ...fields }] } (runtime/trace.js export)
  await watchModel(page);
  await openInMode(page, 'lean', { clock: false });
  await driveTo(page, 'hold');
  const events = await page.evaluate(
    () => ((window as unknown as { __nsweb: { trace: { export(): { events: TraceEvent[] } } } }).__nsweb.trace.export().events).filter((e) => e.kind === 'ss.audit'),
  );
  const ended = events.filter((e) => e.phase === 'end');
  expect(ended.length, 'an ss.audit span for each screen shown').toBeGreaterThanOrEqual(2);
  for (const e of ended) {
    expect(String(e.planHash), 'a full plan hash, never a prefix or a name').toMatch(/^[0-9a-f]{64}$/);
    expect(Number.isInteger(e.violations) && (e.violations as number) >= 0, 'a violation count').toBe(true);
    expect(typeof e.durationMs === 'number' && Number.isFinite(e.durationMs), 'the bus adds a duration').toBe(true);
  }
});
