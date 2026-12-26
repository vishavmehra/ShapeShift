// T-737 (design-doc §28 "choose room, large and simple": Step n of m, More rooms, Back, Help). The hotel has four rooms; the
// worked example (and the gate path) asks for two guests, so three rooms are free and "More rooms" has nothing to hide: the
// disclosure never appears there. That is the data, not the engine. This is the case that shows it: one guest, four free rooms,
// the real flow, spec, copy, contracts and backend, from the plan through the drawing.
//   large-simple  three cards and a closed disclosure "More rooms (1)" that holds the fourth room as a button; Step n of m, Back, Help
//   lean          a list (design-doc §28) with every room as a row, so no disclosure; no count; Help
//   two guests    three free rooms: three cards and no disclosure (why the gate path never shows it)
import { describe, expect, it } from 'vitest';
import { renderPlan } from '../../src/compile/render';
import type { RenderEnv, Tree } from '../../src/compile/render';
import { priceFieldsOf } from '../../src/compile/schema-path';
import { createDataStore } from '../../src/data/store';
import { initialState } from '../../src/flow/state';
import { chromeFor } from '../../src/shell/chrome';
import { deriveFor, MODE_PLAIN } from '../../src/shell/modes';
import type { Mode } from '../../src/shell/modes';
import { screenCountOf } from '../../src/shell/screen-progress';
import type { Glossary, JsonValue, ScreenPlan } from '../../src/types';
import { createHotelBackend } from '../../../../sites/hotel/backend/hotel-backend.js';
import { memoryStore } from '../../../../sites/hotel/backend/stores.js';
import { loadSite } from '../../../../sites/hotel/test/load-site.js';
import { hotelActions, hotelGraph } from './hotel';
import { copy, screensFor } from './real-hotel';

const graph = hotelGraph();
const fresh = initialState(graph);
const step = graph.steps.find((s) => s.id === 'choose_room');
if (step === undefined) throw new Error('the hotel flow has no choose_room');
const site = loadSite() as { glossary: Glossary };
const PRICES = new Set(hotelActions.flatMap((a) => priceFieldsOf(a.outputSchema as never)));
const screens = screensFor(800);

type Found = { count: number; rooms: { id: string; name: string }[] };
/** What the real backend answers for a stay: the rooms that sleep at least `guests`. */
function search(guests: number): Found {
  const backend = createHotelBackend({ ...loadSite(), store: memoryStore(), clock: () => new Date('2026-12-21T06:30:00Z') }) as unknown as {
    actions: Record<string, (args: unknown) => Found>;
  };
  const found = backend.actions['search_rooms']?.({ checkIn: '2027-02-10', nights: 2, guests });
  if (found === undefined) throw new Error('the backend has no search_rooms');
  return found;
}

async function drawn(mode: Mode, found: Found): Promise<{ plan: ScreenPlan; tree: Tree }> {
  const derived = deriveFor(mode);
  const built = await screens(step as NonNullable<typeof step>, derived, fresh);
  if (!built.ok) throw new Error(built.errors.map((e) => e.detail).join('; '));
  const plan = built.pages[0] as ScreenPlan;
  const data = createDataStore();
  data.put('search_rooms', found as unknown as JsonValue);
  const env: RenderEnv = {
    copy,
    glossary: site.glossary,
    locale: 'en-IN',
    plain: MODE_PLAIN[mode],
    data,
    currencyOf: (leaf) => (PRICES.has(leaf) ? 'INR' : undefined),
    chrome: chromeFor(graph, fresh, 'choose_room', mode, { counted: true, screens: screenCountOf(screens, derived) }),
  };
  const r = renderPlan(plan, env);
  if (!r.ok) throw new Error(r.errors.map((e) => e.detail).join('; '));
  return { plan, tree: r.value };
}
const all = (t: Tree): Tree[] => [t, ...(t.children ?? []).flatMap(all)];
const tags = (t: Tree, tag: string): Tree[] => all(t).filter((x) => x.tag === tag);
const items = (t: Tree | undefined) => (t?.props?.['items'] ?? []) as { value: string; title?: string; label?: string; button?: string }[];

describe('the data: why the gate path never shows "More rooms"', () => {
  it('two guests: three rooms are free. One guest: all four', () => {
    expect(search(2).rooms).toHaveLength(3);
    expect(search(1).rooms).toHaveLength(4);
    expect(search(1).count).toBe(4);
  });
});

describe('large-simple, one guest: four free rooms', () => {
  it('the plan is three cards (limit 3) and the counted disclosure, nothing hidden without a count (I6)', async () => {
    const { plan } = await drawn('large-simple', search(1));
    const cards = plan.nodes.find((n) => n.c === 'ss-choice-cards');
    expect(cards).toMatchObject({ limit: 3, items_from: '$data.search_rooms.rooms' });
    expect(plan.nodes.find((n) => n.c === 'ss-more-details')).toMatchObject({ text: 'step.room.more', count: '$hidden.count' });
  });

  it('draws three cards and a closed "More rooms (1)" that holds the fourth room as a button', async () => {
    const found = search(1);
    const { tree } = await drawn('large-simple', found);
    const [shown, hidden] = tags(tree, 'ss-choice-cards');
    expect(items(shown).map((i) => i.title)).toEqual(found.rooms.slice(0, 3).map((r) => r.name));
    const more = tags(tree, 'ss-more-details');
    expect(more).toHaveLength(1);
    expect(more[0]?.attrs).toMatchObject({ text: 'More rooms (1)', count: '1' });
    expect(more[0]?.attrs['open']).toBeUndefined(); // closed until asked
    expect(items(hidden).map((i) => i.title)).toEqual([found.rooms[3]?.name]);
    expect(items(hidden)[0]?.button, 'a button, named like the others').toBe(`Choose ${found.rooms[3]?.name}`);
    expect(items(shown)[0]?.button).toBe(`Choose ${found.rooms[0]?.name}`);
    expect(all(more[0] as Tree)).toContain(hidden); // inside the disclosure
  });

  it('keeps Step n of m, Back and Help on the screen', async () => {
    const { tree } = await drawn('large-simple', search(1));
    const progress = tags(tree, 'ss-progress')[0];
    expect(Number(progress?.attrs['data-ss-n'])).toBeGreaterThan(1);
    expect(Number(progress?.attrs['data-ss-m'])).toBeGreaterThanOrEqual(Number(progress?.attrs['data-ss-n']));
    expect(tags(tree, 'ss-button').some((b) => b.attrs['data-ss-action'] === 'back')).toBe(true);
    expect(tags(tree, 'ss-help')).toHaveLength(1);
  });
});

describe('large-simple, two guests: three free rooms (the gate path)', () => {
  it('three cards and no disclosure: nothing is hidden, so nothing is counted', async () => {
    const found = search(2);
    const { tree } = await drawn('large-simple', found);
    expect(tags(tree, 'ss-more-details')).toHaveLength(0);
    expect(tags(tree, 'ss-choice-cards').flatMap(items)).toHaveLength(3);
  });
});

describe('lean, one guest: a list, every room a row', () => {
  it('has no "More rooms" disclosure, no count, and Help', async () => {
    const found = search(1);
    const { plan, tree } = await drawn('lean', found);
    expect(plan.nodes.some((n) => n.c === 'ss-more-details')).toBe(false);
    expect(tags(tree, 'ss-more-details')).toHaveLength(0);
    expect(tags(tree, 'ss-choice-cards')).toHaveLength(0);
    const list = tags(tree, 'ss-choice-list')[0];
    expect(items(list).map((i) => i.value)).toEqual(found.rooms.map((r) => r.id));
    expect(tags(tree, 'ss-progress')).toHaveLength(0);
    expect(tags(tree, 'ss-help')).toHaveLength(1);
  });
});
