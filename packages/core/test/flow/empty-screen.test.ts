// T-742 (design-doc §18 "Empty"): the screen of a choice that came up empty. The hotel's own flow, contracts and copy tables,
// with the two things the site half adds (an output field `nearestDates` on search_rooms and `choices.room.empty` in its spec)
// laid over them here (the hotel ships both now), and taken away for the cases where the site has not, so the engine half is proven apart from the site: spec key, layout plan, every invariant, and the words.
import { describe, expect, it } from 'vitest';
import { renderPlan } from '../../src/compile/render';
import type { Tree } from '../../src/compile/render';
import { priceFieldsOf } from '../../src/compile/schema-path';
import { createDataStore } from '../../src/data/store';
import { isEmptyChoice } from '../../src/flow/empty-spec';
import { initialState } from '../../src/flow/state';
import { loadSiteSpec } from '../../src/flow/site-spec';
import type { SiteSpec } from '../../src/flow/site-spec';
import { deriveFor } from '../../src/shell/modes';
import type { Mode } from '../../src/shell/modes';
import { createScreens } from '../../src/shell/screens';
import type { JsonValue, ScreenNode } from '../../src/types';
import { LIVE_CATALOG, liveValidators } from '../layout/screen-fixtures';
import { glossary } from '../text/glossary';
import { hasCopy } from './copy-tables';
import { hotelActions, hotelGraph } from './hotel';
import { EMPTY, actionsWith, actionsWithout, specWithEmpty, specWithoutEmpty } from './empty-fixtures';
import { basis, copy, spec } from './real-hotel';

const graph = hotelGraph();
const fresh = initialState(graph);
const step = graph.steps.find((s) => s.id === 'choose_room');
if (step === undefined) throw new Error('the hotel flow has no choose_room');
const MODES: readonly Mode[] = ['lean', 'large-simple', 'one-step'];

const withEmpty = specWithEmpty;
const load = (file: unknown, actions = actionsWith()) => loadSiteSpec(file, { graph, actions, hasCopy });
const loaded = (file: unknown = withEmpty()): SiteSpec => {
  const r = load(file);
  if (!r.ok) throw new Error(r.errors.map((e) => e.detail).join('; '));
  return r.spec;
};
const faults = (file: unknown, actions = actionsWith()): string[] => {
  const r = load(file, actions);
  return r.ok ? [] : r.errors.map((e) => e.detail);
};

const screensOf = (site: SiteSpec | undefined, actions = actionsWith()) =>
  createScreens({ ...basis, contracts: actions, ...(site === undefined ? {} : { spec: site }), catalogView: LIVE_CATALOG, validatePlan: liveValidators.plan, viewportHeightPx: () => 800 });

const PRICES = new Set(hotelActions.flatMap((a) => priceFieldsOf(a.outputSchema as never)));
const all = (t: Tree): Tree[] => [t, ...(t.children ?? []).flatMap(all)];
const draw = (plan: Parameters<typeof renderPlan>[0], found: JsonValue, plain = false) => {
  const data = createDataStore();
  data.put('search_rooms', found);
  const r = renderPlan(plan, { copy, glossary, locale: 'en-IN', plain, data, currencyOf: (leaf) => (PRICES.has(leaf) ? 'INR' : undefined) });
  if (!r.ok) throw new Error(r.errors.map((e) => e.detail).join('; '));
  return r.value;
};
const NEAR: JsonValue = [{ checkIn: '2027-03-19' }, { checkIn: '2027-03-22' }];

describe('the site spec: choices.<field>.empty', () => {
  it('the hotel spec with the empty entry is valid against the schema, the flow, the contracts and the copy tables', () => {
    expect(faults(withEmpty())).toEqual([]);
  });

  it('is optional: the hotel as it stands loads', () => {
    expect(faults(spec)).toEqual([]);
  });

  it('refuses an entry it cannot show, naming the place and never a value', () => {
    const alt = (over: Record<string, unknown>) => withEmpty({ ...EMPTY, alt: { ...EMPTY.alt, ...over } });
    expect(faults(alt({ field: 'room' }))).toEqual([expect.stringContaining('room, which is not an argument of search_rooms asked by a collect step'), expect.stringContaining('items have no room')]);
    expect(faults(alt({ field: 'guestName' }))[0]).toContain('not an argument of search_rooms');
    expect(faults(alt({ from: '$data.search_rooms.count' }))).toEqual([expect.stringContaining('is not a list in search_rooms')]);
    expect(faults(alt({ from: '$data.search_rooms.nothing' }))).toEqual([expect.stringContaining('is not a list in search_rooms')]);
    expect(faults(alt({ link: 'rooms.none.nope' }))).toEqual(['rooms.none.nope is not in the copy table']);
    expect(faults(withEmpty({ ...EMPTY, title: 'rooms.nope.title' }))).toEqual(['rooms.nope.title is not in the copy table']);
    expect(faults(withEmpty(), actionsWith({ type: 'array', items: { type: 'object', properties: { checkIn: { type: 'string' } } } }))).toEqual([expect.stringContaining('needs maxItems')]);
    expect(faults(withEmpty(), actionsWithout())).toEqual([expect.stringContaining('is not a list in search_rooms')]); // the site has not added the field
  });

  it('the schema takes no other key and needs all four', () => {
    expect(faults(withEmpty({ ...EMPTY, extra: 1 }))[0]).toContain('/choices/room/empty');
    expect(faults(withEmpty({ title: EMPTY.title }))[0]).toContain('/choices/room/empty');
    expect(faults(withEmpty({ ...EMPTY, alt: { title: EMPTY.alt.title, link: EMPTY.alt.link, from: EMPTY.alt.from } }))[0]).toContain('/choices/room/empty/alt');
  });
});

describe('the screen: one page, one tap per alternative, Back, and every invariant', () => {
  for (const mode of MODES) {
    it(`${mode}: heading, the alternatives as an immediate list bound to $flow.alternative, Back, no Continue`, async () => {
      const r = await screensOf(loaded())(step, deriveFor(mode), fresh, { empty: true });
      if (!r.ok) throw new Error(r.errors.map((e) => e.detail).join('; ')); // checkPlan ran I1 to I8 inside
      expect(r.pages).toHaveLength(1);
      const nodes: readonly ScreenNode[] = r.pages[0]?.nodes ?? [];
      expect(nodes.map((n) => n.c)).toEqual(['ss-heading', 'ss-choice-list', 'ss-button']);
      expect(nodes[0]).toMatchObject({ level: 1, text: 'rooms.none.title' });
      expect(nodes[1]).toEqual({
        c: 'ss-choice-list',
        legend: 'rooms.none.alt.title',
        mode: 'immediate',
        bind: { action: '$flow.alternative', field: 'checkIn' },
        items_from: '$data.search_rooms.nearestDates',
        item: { value: '$item.checkIn', label: 'rooms.none.alt.link' },
      });
      expect(nodes[2]).toMatchObject({ label: 'action.back.label', bind: { action: '$flow.back' } });
      const actions = nodes.flatMap((n) => (n.bind?.action === undefined ? [] : [n.bind.action]));
      expect(actions).not.toContain('$flow.continue');
      expect(actions).not.toContain('$flow.choose');
    });
  }

  it('without the flag, or without the site\'s entry, the step is its ordinary screen', async () => {
    const plain = await screensOf(loaded())(step, deriveFor('large-simple'), fresh);
    if (!plain.ok) throw new Error(plain.errors.map((e) => e.detail).join('; '));
    expect(plain.pages[0]?.nodes.some((n) => n.items_from === '$data.search_rooms.rooms')).toBe(true);
    const noEntry = await screensOf(loaded(specWithoutEmpty()))(step, deriveFor('large-simple'), fresh, { empty: true });
    expect(noEntry.ok && noEntry.pages[0]?.nodes.some((n) => n.items_from === '$data.search_rooms.rooms')).toBe(true);
  });

  it('the same step in every window: still one page (a heading, a list and Back cannot be cut)', async () => {
    for (const height of [240, 480, 1400]) {
      const screens = createScreens({ ...basis, contracts: actionsWith(), spec: loaded(), catalogView: LIVE_CATALOG, validatePlan: liveValidators.plan, viewportHeightPx: () => height });
      const r = await screens(step, deriveFor('large-simple'), fresh, { empty: true });
      expect(r.ok && r.pages.length, `window ${height}`).toBe(1);
    }
  });
});

describe('the words: copy keys only, the alternatives from the data', () => {
  it('draws the heading, one button per alternative with the site\'s words and the day as the value, then Back', async () => {
    const r = await screensOf(loaded())(step, deriveFor('large-simple'), fresh, { empty: true });
    if (!r.ok || r.pages[0] === undefined) throw new Error('no page');
    const tree = draw(r.pages[0], { count: 0, rooms: [], nearestDates: NEAR }, true);
    const heading = all(tree).find((t) => t.tag === 'ss-heading');
    expect(heading?.attrs['text']).toBe('No rooms are free');
    const list = all(tree).find((t) => t.tag === 'ss-choice-list');
    expect(list?.attrs).toMatchObject({ mode: 'immediate', 'data-ss-action': 'alternative', 'data-ss-field': 'checkIn', legend: 'Nearest free dates' });
    const items = (list?.props?.['items'] ?? []) as { value: string; label: string }[];
    expect(items.map((i) => i.value)).toEqual(['2027-03-19', '2027-03-22']);
    expect(items.map((i) => i.label)).toEqual([expect.stringMatching(/^Show rooms from .*19/), expect.stringMatching(/^Show rooms from .*22/)]);
    expect(all(tree).some((t) => t.tag === 'ss-button' && t.attrs['data-ss-action'] === 'back')).toBe(true);
    expect(all(tree).some((t) => t.tag === 'ss-choice-cards')).toBe(false); // no room is offered that is not free
  });

  it('with no alternative the page says there is nothing to choose, and Back is still there', async () => {
    const r = await screensOf(loaded())(step, deriveFor('large-simple'), fresh, { empty: true });
    if (!r.ok || r.pages[0] === undefined) throw new Error('no page');
    const tree = draw(r.pages[0], { count: 0, rooms: [], nearestDates: [] });
    expect(all(tree).some((t) => t.tag === 'ss-choice-list')).toBe(false);
    expect(all(tree).find((t) => t.attrs['data-ss-empty'] !== undefined)?.attrs['text']).toBe('There is nothing to choose from here. Go back and change an answer.');
    expect(all(tree).some((t) => t.tag === 'ss-button' && t.attrs['data-ss-action'] === 'back')).toBe(true);
  });
});

describe('isEmptyChoice: the data decides, never the plan', () => {
  const at = (found: JsonValue | undefined) => {
    const data = createDataStore();
    if (found !== undefined) data.put('search_rooms', found);
    return isEmptyChoice(step, data);
  };
  it('is true only for a list that was read and holds nothing', () => {
    expect(at({ count: 0, rooms: [] })).toBe(true);
    expect(at({ count: 1, rooms: [{ id: 'garden' }] })).toBe(false);
    expect(at(undefined)).toBe(false); // not read yet: nothing has been asked
    expect(at({ count: 0 })).toBe(false); // not a list
  });

  it('is false for every step that is not a choice', () => {
    const data = createDataStore();
    data.put('search_rooms', { count: 0, rooms: [] });
    for (const s of graph.steps.filter((x) => x.kind !== 'choose')) expect(isEmptyChoice(s, data)).toBe(false);
  });
});
