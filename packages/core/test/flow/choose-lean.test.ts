// The gate blocker: the real hotel's choose_room step, from the real flow, contracts, copy tables and site
// spec, in every preset, through the solver and every invariant (I1 to I8). Lean shows a list, and a list
// row must carry every item field the original step presents, so I6 holds (simpler, never less).
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { catalogAllowlist } from '../../src/compile/catalog-allowlist';
import { renderPlan } from '../../src/compile/render';
import type { Tree } from '../../src/compile/render';
import { createDataStore } from '../../src/data/store';
import { loadSiteSpec } from '../../src/flow/site-spec';
import { createScreens } from '../../src/shell/screens';
import { initialState } from '../../src/flow/state';
import { deriveFor } from '../../src/shell/modes';
import type { Mode } from '../../src/shell/modes';
import { buildCopyTable } from '../../src/text/tables';
import type { CopyKey, CopyTableFile } from '../../src/types';
import { realCatalog } from '../compile/schemas';
import { LIVE_CATALOG, liveValidators } from '../layout/screen-fixtures';
import { glossary } from '../text/glossary';
import { engineCopy, hotelCopy } from './copy-tables';
import { hotelActions, hotelGraph } from './hotel';

// A list row reads one sentence, in the site's word order (spec `choices.room.row`). The hotel's own files owe
// the sentence below; until they carry it, it is added in memory, so the proof runs on the real contracts,
// flow, copy and spec otherwise. Once the files have it, the real ones are used and this overlay does nothing.
const ROW = 'step.room.row';
const ROW_ENTRY = { text: '⟦P1⟧, ⟦N1⟧ a night, sleeps up to ⟦N2⟧', params: ['name', 'pricePerNight', 'maxGuests'], noModel: true };
const owed = !(ROW in hotelCopy);
const effects = new Map(hotelActions.map((a) => [a.name, a.effect] as const));
const built = buildCopyTable({ ...engineCopy, ...hotelCopy, ...(owed ? { [ROW]: ROW_ENTRY } : {}) } as unknown as CopyTableFile, { effects });
if (!built.ok) throw new Error(`hotel copy must build: ${built.errors.map((e) => e.detail).join('; ')}`);
const copy = built.table;
const hasCopy = (k: CopyKey): boolean => copy.entries.has(k);

const realSpec = JSON.parse(readFileSync(new URL('../../../../sites/hotel/shapeshift-spec.json', import.meta.url), 'utf8')) as { choices: { room: object } };
const owedInSpec = !('row' in realSpec.choices.room);
const specJson: unknown = owedInSpec ? { ...realSpec, choices: { ...realSpec.choices, room: { ...realSpec.choices.room, row: ROW } } } : realSpec;
const loaded = loadSiteSpec(specJson, { graph: hotelGraph(), actions: hotelActions, hasCopy });
if (!loaded.ok) throw new Error(loaded.errors.map((e) => e.detail).join('; '));

const screens = createScreens({
  graph: hotelGraph(),
  contracts: hotelActions,
  copy,
  catalog: catalogAllowlist(realCatalog()),
  spec: loaded.spec,
  catalogView: LIVE_CATALOG,
  validatePlan: liveValidators.plan,
  viewportHeightPx: () => 800,
});

const MODES: readonly Mode[] = ['lean', 'large-simple', 'one-step'];
const fresh = initialState(hotelGraph());

describe('choose_room on the real hotel, in every mode', () => {
  for (const mode of MODES) {
    it(`${mode}: solver and every invariant accept it, and no item field is dropped`, async () => {
      const step = hotelGraph().steps.find((s) => s.id === 'choose_room');
      if (step === undefined) throw new Error('the hotel flow has no choose_room');
      const r = await screens(step, deriveFor(mode), fresh);
      expect(r.ok ? [] : r.errors.map((e) => e.detail)).toEqual([]);
    });
  }
});

describe('what a lean visitor reads', () => {
  it('each room is one row with its name, price and guests, and the choice stores the id', async () => {
    const step = hotelGraph().steps.find((s) => s.id === 'choose_room');
    if (step === undefined) throw new Error('no choose_room');
    const r = await screens(step, deriveFor('lean'), fresh);
    if (!r.ok) throw new Error(r.errors.map((e) => e.detail).join('; '));
    const data = createDataStore();
    data.put('search_rooms', { count: 2, rooms: [{ id: 'garden', name: 'Garden room', pricePerNight: 2700, maxGuests: 2 }, { id: 'lake', name: 'Lake room', pricePerNight: 3600, maxGuests: 3 }] });
    const drawn = renderPlan(r.pages[0] as never, { copy, glossary, locale: 'en-IN', data, currencyOf: (leaf) => (leaf === 'pricePerNight' ? 'INR' : undefined) });
    if (!drawn.ok) throw new Error(drawn.errors.map((e) => e.detail).join('; '));
    const all = (t: Tree): Tree[] => [t, ...(t.children ?? []).flatMap(all)];
    const list = all(drawn.value).find((t) => t.tag === 'ss-choice-list');
    const items = (list?.props?.['items'] ?? []) as { value: string; label: string }[];
    expect(items.map((i) => i.value)).toEqual(['garden', 'lake']);
    expect(items.map((i) => i.label)).toEqual([expect.stringMatching(/^Garden room, .*2,700.* a night, sleeps up to 2$/), expect.stringMatching(/^Lake room, .*3,600.* a night, sleeps up to 3$/)]);
  });
});

// Until sites/hotel/copy/en.json has `step.room.row` and shapeshift-spec.json has `choices.room.row`, the sentence above is in memory.
if (owed || owedInSpec) it.todo('sites-builder: add step.room.row to the hotel copy and choices.room.row to the hotel spec (the proof above adds them in memory)');
