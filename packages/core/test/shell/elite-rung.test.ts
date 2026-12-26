// T-236, T-257 (flow.md F-03): the elite rung of the live-audit fallback. A refused screen is replaced by each other layout the build shipped for the
// same class and window, nearest first, one attempt per layout; then the lean page; then the original page. Every elite goes through checkPlan for THIS
// visitor first (screens.ts offers) and through the surface's I5 gate when shown (a refusal there is a refusal here). Real hotel, no browser.
import { describe, expect, it, vi } from 'vitest';
import { initialState } from '../../src/flow/state';
import { showOrFallBack } from '../../src/shell/audit-ladder';
import { eliteOffers } from '../../src/shell/elite-offers';
import { deriveFor } from '../../src/shell/modes';
import { createScreens } from '../../src/shell/screens';
import type { FlowStep, ScreenPlan } from '../../src/types';
import { LIVE_CATALOG, liveValidators } from '../layout/screen-fixtures';
import { hotelGraph } from '../flow/hotel';
import { basis, spec } from '../flow/real-hotel';

const plan = (id: string): ScreenPlan => ({ id }) as unknown as ScreenPlan;
const refusal = (): Error => Object.assign(new Error('screen refused'), { errors: [{ code: 'INVARIANT', detail: 'I5', at: 'x' }] });
const CHOSEN = plan('chosen');
const E1 = plan('elite-1');
const E2 = plan('elite-2');
const LEAN = plan('lean');
const asOffer = (p: ScreenPlan) => ({ plan: p, io: `${(p as unknown as { id: string }).id}-io` });
const leanOffer = () => Promise.resolve(asOffer(LEAN));
/** A surface that refuses the plans named and shows the rest. */
const surface = (...refused: ScreenPlan[]) => vi.fn(async (p: ScreenPlan) => { if (refused.includes(p)) throw refusal(); });

describe('the ladder with elite layouts', () => {
  it('an elite that passes is shown, in order after the chosen one; the lean page is never built', async () => {
    const show = surface(CHOSEN, E1);
    const lean = vi.fn(leanOffer);
    await showOrFallBack(CHOSEN, 'io', lean, show, async () => [asOffer(E1), asOffer(E2)]);
    expect(show.mock.calls.map((c) => c[0])).toEqual([CHOSEN, E1, E2]);
    expect(lean).not.toHaveBeenCalled();
  });

  it('every elite refused: the lean page is tried next, with its own io', async () => {
    const show = surface(CHOSEN, E1, E2);
    await showOrFallBack(CHOSEN, 'io', leanOffer, show, async () => [asOffer(E1), asOffer(E2)]);
    expect(show.mock.calls).toEqual([[CHOSEN, 'io'], [E1, 'elite-1-io'], [E2, 'elite-2-io'], [LEAN, 'lean-io']]);
  });

  it('everything refused: the first refusal is thrown (the original page comes back) and nothing refused was shown', async () => {
    const one = refusal();
    const shown: ScreenPlan[] = [];
    const show = async (p: ScreenPlan): Promise<void> => {
      throw p === CHOSEN ? one : refusal();
    };
    await expect(showOrFallBack(CHOSEN, 'io', leanOffer, show, async () => [asOffer(E1)])).rejects.toBe(one);
    expect(shown).toEqual([]);
  });

  it('an elite that is the very plan already refused, or listed twice, is asked once at most', async () => {
    const show = surface(CHOSEN, E1);
    await showOrFallBack(CHOSEN, 'io', async () => undefined, show, async () => [asOffer(CHOSEN), asOffer(E1), asOffer(E1), asOffer(E2)]).catch(() => undefined);
    expect(show.mock.calls.map((c) => c[0])).toEqual([CHOSEN, E1, E2]);
  });

  it('an error that is not a refusal on an elite ends it at once: no later elite, no lean page', async () => {
    const lean = vi.fn(leanOffer);
    const first = refusal();
    const broken = new Error('boom');
    const show = vi.fn(async (p: ScreenPlan) => {
      if (p === CHOSEN) throw first;
      if (p === E1) throw broken;
    });
    await expect(showOrFallBack(CHOSEN, 'io', lean, show, async () => [asOffer(E1), asOffer(E2)])).rejects.toBe(first);
    expect(show.mock.calls.map((c) => c[0])).toEqual([CHOSEN, E1]);
    expect(lean).not.toHaveBeenCalled();
  });

  it('elites are asked for only after a refusal', async () => {
    const elites = vi.fn(async () => [asOffer(E1)]);
    await showOrFallBack(CHOSEN, 'io', leanOffer, surface(), elites);
    expect(elites).not.toHaveBeenCalled();
  });
});

describe('the elite offers of a step (screens.offers)', () => {
  const lean = deriveFor('lean');
  const state = initialState(hotelGraph());
  const stepOf = (id: string): FlowStep => hotelGraph().steps.find((s) => s.id === id) as FlowStep;
  const base = { ...basis, spec, catalogView: LIVE_CATALOG, validatePlan: liveValidators.plan, viewportHeightPx: () => 800 };
  const live = async (id: string): Promise<readonly ScreenPlan[]> => {
    const r = await createScreens(base)(stepOf(id), lean, state);
    if (!r.ok) throw new Error(r.errors.map((e) => e.detail).join('; '));
    return r.pages;
  };

  it('keeps a layout that passes checkPlan and drops one that does not; the build\'s hashes of the refused pages are passed on', async () => {
    const good = await live('guests');
    const hollow = good.map((p) => ({ ...p, nodes: p.nodes.filter((n) => n.bind?.field === undefined) }));
    const elites = vi.fn<(step: string, d: unknown, refused: readonly string[]) => ScreenPlan[][]>(() => [hollow, good.map((p) => ({ ...p, source: 'shipped' as const }))]);
    const screens = createScreens({ ...base, elites: elites as never });
    const offered = await screens.offers?.(stepOf('guests'), lean, state, ['abc']);
    expect(offered?.map((pages) => pages.map((p) => p.source))).toEqual([good.map(() => 'shipped')]);
    expect(elites.mock.calls[0]?.[2]).toEqual(['abc']);
  });

  it('a step whose screen is always solved live (the start of the stay run) offers nothing: the layout would be ignored', async () => {
    const elites = vi.fn(() => [[plan('x')]]);
    const screens = createScreens({ ...base, elites: elites as never });
    expect(await screens.offers?.(stepOf('dates'), lean, state, [])).toEqual([]);
  });

  it('a site that ships no elites has no offers at all', () => {
    expect(createScreens(base).offers).toBeUndefined();
  });
});

describe('eliteOffers (the shell side)', () => {
  const ask = (over: Partial<Parameters<typeof eliteOffers>[0]> = {}) => ({
    screens: { offers: vi.fn(async () => [[plan('a0'), plan('a1')], [plan('b0')]]) } as never,
    step: { id: 'guests' } as never,
    derived: deriveFor('lean'),
    state: initialState(hotelGraph()),
    pages: [CHOSEN],
    page: 1,
    io: 'io',
    plain: true,
    ...over,
  });

  it('offers the page at the chosen page\'s index (the last one when a layout has fewer), each with the screen\'s own io', async () => {
    const offered = await eliteOffers(ask());
    expect(offered).toEqual([{ plan: plan('a1'), io: 'io' }, { plan: plan('b0'), io: 'io' }]);
  });

  it('passes the hashes of the refused pages, so a layout that shares one is never offered (audit/next-elite.ts)', async () => {
    const a = ask();
    await eliteOffers(a);
    const refused = (a.screens as unknown as { offers: { mock: { calls: unknown[][] } } }).offers.mock.calls[0]?.[3] as string[];
    expect(refused).toHaveLength(1);
    expect(refused[0]).toMatch(/^[0-9a-f]{64}$/);
  });

  it('a screen with an error summary, a hold line or an empty choice has no elites, and the source is not even asked', async () => {
    const a = ask({ plain: false });
    expect(await eliteOffers(a)).toEqual([]);
    expect((a.screens as unknown as { offers: ReturnType<typeof vi.fn> }).offers).not.toHaveBeenCalled();
  });
});
