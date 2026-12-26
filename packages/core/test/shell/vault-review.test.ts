// D-111 (SC 3.3.4) on the real hotel flow: the review shows the guest's name and email, read from the vault at
// render time. The plan carries only the pointer `$vault.<field>`; a canary typed by the guest is on the drawn
// row and nowhere else: not in a plan, a span, a trace event, a FlowEvent, the DataStore, the model history or the
// console (R6). The renderer is the real one (compile/render); only the DOM is left out.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderPlan } from '../../src/compile/render';
import type { RenderEnv, Tree } from '../../src/compile/render';
import { buildCopyTable } from '../../src/text/tables';
import type { Effect } from '../../src/types';
import { createVault } from '../../src/vault/vault';
import { contracts, glossary, hotelCopyFile, makeSite, toGuest, type TestSite } from './fake-site';
import type { Mode } from '../../src/shell/modes';

const NAME = 'Canary Quillon 8f3a';
const EMAIL = 'canary.8f3a@example.test';
const MODES: readonly Mode[] = ['lean', 'large-simple', 'one-step'];

const table = (() => {
  const built = buildCopyTable(hotelCopyFile, { effects: new Map<string, Effect>(contracts.map((c) => [c.name, c.effect])) });
  if (!built.ok) throw new Error('hotel copy table invalid');
  return built.table;
})();
const all = (t: Tree): Tree[] => [t, ...(t.children ?? []).flatMap(all)];
const rows = (t: Tree): { term: string; value: string }[] =>
  all(t).filter((x) => x.tag === 'ss-review').flatMap((r) => (r.props?.['groups'] as { lines: { term: string; value: string }[] }[]).flatMap((g) => g.lines));

/** Walk to the review with the canary typed as the guest's details. */
async function atReview(mode: Mode, vault = createVault()): Promise<TestSite> {
  const t = await makeSite({ mode, options: { vault } });
  await toGuest(t);
  await t.tap('$flow.continue', { guestName: NAME, guestEmail: EMAIL });
  expect(t.at()).toBe('review');
  return t;
}
/** Every page of the review as the shell showed it (a split review is walked with Next). */
async function reviewPages(t: TestSite) {
  const seen = [t.surface.last];
  while (seen.at(-1)?.plan.page !== undefined && (seen.at(-1)?.plan.page?.index ?? 0) + 1 < (seen.at(-1)?.plan.page?.count ?? 0)) {
    await t.tap('$flow.next');
    seen.push(t.surface.last);
  }
  return seen;
}
/** The review drawn the way the surface draws it, from what the surface was given. */
const drawn = (shown: { plan: Parameters<typeof renderPlan>[0]; io: { data: RenderEnv['data']; vault: NonNullable<RenderEnv['vault']> } }): Tree => {
  const r = renderPlan(shown.plan, { copy: table, glossary, locale: 'en-IN', data: shown.io.data, vault: shown.io.vault, currencyOf: (leaf) => (['roomCost', 'cleaningFee', 'total'].includes(leaf) ? 'INR' : undefined) });
  if (!r.ok) throw new Error(r.errors.map((e) => e.detail).join('; '));
  return r.value;
};

afterEach(() => vi.restoreAllMocks());

describe.each(MODES)('the review in %s mode shows the guest\'s own details', (mode) => {
  it('the name and email are on the drawn rows, from the vault', async () => {
    const t = await atReview(mode);
    const values = (await reviewPages(t)).flatMap((s) => rows(drawn(s)).map((r) => r.value));
    expect(values).toContain(NAME);
    expect(values).toContain(EMAIL);
    expect(t.failures).toEqual([]);
  });

  it('the plans carry the pointers only; the canary is in no plan, event, span, trace, store, history or log', async () => {
    const logs: unknown[][] = [];
    for (const m of ['log', 'info', 'warn', 'error', 'debug'] as const) vi.spyOn(console, m).mockImplementation((...a: unknown[]) => void logs.push(a));
    const t = await atReview(mode);
    const pages = await reviewPages(t);
    const planText = JSON.stringify(pages.map((p) => p.plan));
    expect(planText).toMatch(/\$vault\.guestName/);
    expect(planText).toMatch(/\$vault\.guestEmail/);
    const elsewhere = JSON.stringify([
      t.surface.shown.map((s) => s.plan),
      t.site.store.events(),
      t.site.store.state(),
      t.trace.events,
      t.site.data.get('quote_stay'),
      t.engine.history,
      t.surface.statuses,
      t.surface.alerts,
      logs,
    ]);
    expect(elsewhere).not.toContain('Quillon');
    expect(elsewhere).not.toContain('canary.8f3a');
  });

  it('forget me: with the vault empty the review is refused, never drawn with blanks', async () => {
    const vault = createVault();
    const t = await atReview(mode, vault);
    const pages = await reviewPages(t);
    vault.clear();
    expect(() => pages.forEach(drawn)).toThrow(/no vault value for guest/);
  });
});
