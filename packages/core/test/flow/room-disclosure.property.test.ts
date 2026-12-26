// Independent check (B13, verifier; D-156 / design-doc 28 lean row room_details: "expandable in the list"). The lean room list
// shows each room with a disclosure of its details. Over the real hotel (spec, contracts, glossary, real backend answers):
//   - the plan: the disclosure is a copy-key summary plus lines that are copy keys or `$item.<leaf>` of get_room_details'
//     own output schema (I2: no leaf the read cannot give), at any window height;
//   - the drawing: every row of a joined room carries the disclosure; it is text only (a summary and lines), so no write or
//     other control can sit inside it (I3), and the page keeps its one hold button outside the list;
//   - the words: the locked cancellation term and the breakfast term read the glossary wording, in English and in Hindi (I4);
//   - I6 only counts more: the fields the disclosure shows are in `shownFields`, and the plan without it shows no more;
//   - a disclosure line that names a leaf the details do not have is caught by the leaf check; drawn, it is "Not stated" (D-99).
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { renderPlan } from '../../src/compile/render';
import type { RenderEnv, Tree } from '../../src/compile/render';
import { isBindingPath, lastSegment, shownFields } from '../../src/compile/plan-walk';
import { priceFieldsOf } from '../../src/compile/schema-path';
import { createDataStore } from '../../src/data/store';
import { initialState } from '../../src/flow/state';
import { deriveFor } from '../../src/shell/modes';
import { createScreens } from '../../src/shell/screens';
import type { Glossary, ScreenNode, ScreenPlan } from '../../src/types';
import { LIVE_CATALOG, liveValidators } from '../layout/screen-fixtures';
import { createHotelBackend } from '../../../../sites/hotel/backend/hotel-backend.js';
import { memoryStore } from '../../../../sites/hotel/backend/stores.js';
import { loadSite } from '../../../../sites/hotel/test/load-site.js';
import { hotelActions, hotelGraph } from './hotel';
import { basis, copy, spec } from './real-hotel';

const graph = hotelGraph();
const lean = deriveFor('lean');
const site = loadSite() as { glossary: Glossary };
const PRICES = new Set(hotelActions.flatMap((a) => priceFieldsOf(a.outputSchema as never)));
const WINDOW = fc.integer({ min: 240, max: 1400 });
const detailsOutput = hotelActions.find((a) => a.name === 'get_room_details')?.outputSchema as { properties?: Record<string, unknown> } | undefined;
const DETAIL_LEAVES = new Set(Object.keys(detailsOutput?.properties ?? {}));

async function roomPage(vp: number): Promise<ScreenPlan> {
  const screens = createScreens({ ...basis, spec, catalogView: LIVE_CATALOG, validatePlan: liveValidators.plan, viewportHeightPx: () => vp });
  const step = graph.steps.find((s) => s.id === 'choose_room');
  if (!step) throw new Error('the hotel flow has no choose_room step');
  const r = await screens(step, lean, initialState(graph));
  if (!r.ok) throw new Error(r.errors.map((e) => e.detail).join('; '));
  if (r.pages.length !== 1) throw new Error(`${r.pages.length} pages`);
  return r.pages[0] as ScreenPlan;
}
const listOf = (page: ScreenPlan): ScreenNode => {
  const node = page.nodes.find((n) => n.item !== undefined && 'label' in n.item);
  if (!node) throw new Error('no room list on the lean room page');
  return node;
};

/** The real backend's rooms for a stay, each joined with its own details read, as the shell joins them for the list. */
function joined() {
  const backend = createHotelBackend({ ...loadSite(), store: memoryStore(), clock: () => new Date('2026-12-21T06:30:00Z') }) as unknown as {
    actions: Record<string, (args: unknown) => { rooms?: { id: string }[] }>;
  };
  const found = backend.actions['search_rooms']?.({ checkIn: '2027-02-10', nights: 2, guests: 1 });
  const rooms = (found?.rooms ?? []).map((r) => ({ ...r, details: backend.actions['get_room_details']?.({ room: r.id }) }));
  return { count: rooms.length, rooms };
}
function envFor(locale: string, rooms = joined()): RenderEnv {
  const data = createDataStore();
  data.put('search_rooms' as never, rooms as never);
  return { copy, glossary: site.glossary, locale, data, currencyOf: (leaf) => (PRICES.has(leaf) ? 'INR' : undefined) };
}
type Row = { value: string; label: string; details?: { text: string; lines: string[] } };
const all = (t: Tree): Tree[] => [t, ...(t.children ?? []).flatMap(all)];
function rowsOf(page: ScreenPlan, env: RenderEnv): { rows: Row[]; tree: Tree } {
  const r = renderPlan(page, env);
  if (!r.ok) throw new Error(r.errors.map((e) => e.detail).join('; '));
  const list = all(r.value).find((t) => t.tag === 'ss-choice-list');
  return { rows: ((list?.props?.['items'] as Row[] | undefined) ?? []), tree: r.value };
}

describe('the plan of the lean room list carries a disclosure that only reads the details (I2, I4)', () => {
  it('summary is a copy key; every line is a copy key or a leaf of get_room_details (any window)', async () => {
    expect(DETAIL_LEAVES.size, 'guard: the details read has an output schema').toBeGreaterThan(3);
    await fc.assert(
      fc.asyncProperty(WINDOW, async (vp) => {
        const item = listOf(await roomPage(vp)).item as { details?: { text: string; lines: string[] } };
        const d = item.details;
        expect(d, 'the lean room rows have a disclosure').toBeDefined();
        expect(isBindingPath(d?.text ?? '$'), 'the summary is a copy key, not a binding').toBe(false);
        for (const line of d?.lines ?? []) {
          if (isBindingPath(line)) {
            expect(line.startsWith('$item.'), `${line} reads the joined record only`).toBe(true);
            expect(DETAIL_LEAVES.has(lastSegment(line)), `${line} is not a field of get_room_details`).toBe(true);
          } else expect(copy.entries.has(line as never), `${line} is a key of the copy table`).toBe(true);
        }
      }),
      { numRuns: 15 },
    );
  });

  // B13-F12 (low): `$item.<leaf>` is not typed against any schema at compile time (typed-bindings checks `$data` paths, and
  // `$item` only for "inside a list"), so a typo in a disclosure line is caught by the check above, not by the compiler. At
  // drawing it is the D-99 "Not stated" (never empty, never made up), so nothing false is shown, but the line is useless.
  it('negative: a leaf the details read does not give is caught by the same check; drawn, it says "Not stated", never a value', async () => {
    const page = await roomPage(844);
    const list = listOf(page);
    const bad = (line: string): ScreenPlan => ({
      ...page,
      nodes: page.nodes.map((n) => (n === list ? { ...n, item: { ...(n.item as object), details: { text: (n.item as { details: { text: string } }).details.text, lines: [line] } } } : n)) as ScreenNode[],
    });
    const mutated = listOf(bad('$item.nope')).item as unknown as { details: { lines: string[] } };
    expect(DETAIL_LEAVES.has(lastSegment(mutated.details.lines[0] as string))).toBe(false);
    const { rows } = rowsOf(bad('$item.nope'), envFor('en-IN'));
    const none = copy.entries.get('value.none' as never)?.text;
    expect(none, 'guard: the engine copy has the word for a missing value').toBe('Not stated');
    for (const row of rows) expect(row.details?.lines, row.value).toEqual([none]);
  });
});

describe('the drawn rows (I3, I4)', () => {
  it('every room has its disclosure, and it is a summary and text lines only', async () => {
    const { rows } = rowsOf(await roomPage(844), envFor('en-IN'));
    expect(rows.length).toBe(4);
    for (const row of rows) {
      expect(row.details, row.value).toBeDefined();
      expect(Object.keys(row).sort()).toEqual(['details', 'label', 'value']);
      expect(Object.keys(row.details ?? {}).sort()).toEqual(['lines', 'text']);
      expect(typeof row.details?.text).toBe('string');
      expect((row.details?.lines ?? []).every((l) => typeof l === 'string' && l.length > 0)).toBe(true);
    }
  });

  it('the page keeps its one hold button outside the list; the list holds no control', async () => {
    const page = await roomPage(844);
    const { tree } = rowsOf(page, envFor('en-IN'));
    const list = all(tree).find((t) => t.tag === 'ss-choice-list') as Tree;
    expect(all(list).filter((t) => t !== list), 'nothing is nested in the list').toEqual([]);
    const holds = all(tree).filter((t) => t.tag === 'ss-button' && String(t.attrs?.['data-ss-action'] ?? '').includes('hold_room'));
    expect(holds).toHaveLength(1);
  });

  it('the locked cancellation wording and the breakfast term come from the glossary, English and Hindi (I4)', async () => {
    const page = await roomPage(844);
    const rooms = joined();
    for (const locale of ['en-IN', 'hi-IN'] as const) {
      const { rows } = rowsOf(page, envFor(locale, rooms));
      const lang = locale === 'hi-IN' ? 'hi' : 'en';
      for (const room of rooms.rooms) {
        const d = room.details as unknown as { cancellationTerm: string; breakfast: string };
        const row = rows.find((r) => r.value === room.id);
        const lines = row?.details?.lines ?? [];
        const term = (text: string): string => {
          const entry = Object.values(site.glossary.locked).find((e) => e.en === text);
          return entry === undefined ? text : entry[lang];
        };
        expect(lines, `${room.id} ${locale}: cancellation`).toContain(term(d.cancellationTerm));
        expect(lines, `${room.id} ${locale}: breakfast`).toContain(term(d.breakfast));
      }
    }
  });
});

describe('I6 only counts more', () => {
  it('the disclosure fields are shown, and taking the disclosure away shows no more', async () => {
    const page = await roomPage(844);
    const list = listOf(page);
    const without: ScreenPlan = {
      ...page,
      nodes: page.nodes.map((n) => {
        if (n !== list) return n;
        return { ...n, item: Object.fromEntries(Object.entries(n.item as object).filter(([k]) => k !== 'details')) };
      }) as ScreenNode[],
    };
    const withIt = shownFields(page, basis.copy.entries as never);
    const bare = shownFields(without, basis.copy.entries as never);
    for (const f of bare) expect(withIt.has(f), `${f} is still counted`).toBe(true);
    for (const f of ['breakfast', 'cancellationTerm', 'accessibility']) expect(withIt.has(f), `${f} is counted as shown`).toBe(true);
    expect(withIt.size).toBeGreaterThan(bare.size);
  });
});
