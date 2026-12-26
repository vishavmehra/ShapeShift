// D-159: the prices of a shaped hotel screen read exactly like the original hotel pages. The real hotel
// spec, flow, contracts and copy draw the choose_room and room_details screens in large-simple from
// the seeded room data; each room's text is compared with the same room's original page, character
// for character. A price that differs here is a price the visitor would see change between the two.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { renderPlan } from '../../src/compile/render';
import type { RenderEnv, Tree } from '../../src/compile/render';
import { createDataStore } from '../../src/data/store';
import { loadSiteSpec } from '../../src/flow/site-spec';
import { buildStepSpec } from '../../src/flow/step-spec';
import { solve } from '../../src/layout/solver';
import { buildCopyTable } from '../../src/text/tables';
import type { CopyKey, CopyTableFile, JsonValue, ScreenPlan } from '../../src/types';
import { engineCopy, hotelCopy } from '../flow/copy-tables';
import { hotelActions, hotelGraph } from '../flow/hotel';
import { derivedFor } from '../layout/fixtures';
import { LIVE_CATALOG } from '../layout/screen-fixtures';
import { glossary } from './glossary';

const site = (file: string): URL => new URL(`../../../../sites/hotel/${file}`, import.meta.url);
const json = (file: string): unknown => JSON.parse(readFileSync(site(file), 'utf8'));

const effects = new Map(hotelActions.map((a) => [a.name, a.effect] as const));
const built = buildCopyTable({ ...engineCopy, ...hotelCopy } as unknown as CopyTableFile, { effects });
if (!built.ok) throw new Error(`hotel copy must build: ${built.errors.map((e) => e.detail).join('; ')}`);
const { table } = built;
const hasCopy = (k: CopyKey): boolean => table.entries.has(k);

interface Room { id: string; pricePerNight: number; cleaningFee: number; maxGuests: number; floor: number }
const ROOMS = (json('data/rooms.json') as { rooms: Room[] }).rooms;
/** Display names are the original pages' own h1: the data file holds no names. */
const original = (id: string): { name: string; price: string; cleaning: string } => {
  const html = readFileSync(site(`room-${id}.html`), 'utf8');
  const pick = (re: RegExp): string => re.exec(html)?.[1] ?? '';
  return { name: pick(/<h1 class="display">(.*?)<\/h1>/), price: pick(/<p class="price">(.*?)<\/p>/), cleaning: pick(/<li>(Cleaning fee: .*?)<\/li>/) };
};

function plansFor(step: string): readonly ScreenPlan[] {
  const loaded = loadSiteSpec(json('shapeshift-spec.json'), { graph: hotelGraph(), actions: hotelActions, hasCopy });
  if (!loaded.ok) throw new Error(loaded.errors.map((e) => e.detail).join('; '));
  const spec = buildStepSpec(step as never, { graph: hotelGraph(), actions: hotelActions, copy: loaded.spec, hasCopy });
  if (!spec.ok) throw new Error(spec.errors.map((e) => e.detail).join('; '));
  const solved = solve({ step: spec.spec, derived: derivedFor('large-simple', 200), catalog: LIVE_CATALOG, viewportHeightPx: 800 });
  if (!solved.ok) throw new Error(`solve: ${solved.reason}`);
  return solved.value.plans;
}

function draw(step: string, action: string, data: Record<string, JsonValue>): Tree[] {
  const store = createDataStore();
  store.put(action as never, data);
  const env: RenderEnv = {
    copy: table, glossary, locale: 'en-IN', data: store,
    currencyOf: (leaf) => (leaf === 'pricePerNight' || leaf === 'cleaningFee' ? 'INR' : undefined),
  };
  return plansFor(step).map((plan) => {
    const r = renderPlan(plan, env);
    if (!r.ok) throw new Error(r.errors.map((e) => e.detail).join('; '));
    return r.value;
  });
}
const all = (t: Tree): Tree[] => [t, ...(t.children ?? []).flatMap(all)];

describe('a shaped hotel quote reads like the original page for the same room (D-159)', () => {
  it('the price a night on the choose-room cards and the cleaning fee on the room screen equal the room page', () => {
    const names = ROOMS.map((r) => original(r.id).name);
    const cards = draw('choose_room', 'search_rooms', {
      count: ROOMS.length,
      rooms: ROOMS.map((r, i) => ({ id: r.id, name: names[i] ?? '', pricePerNight: r.pricePerNight, maxGuests: r.maxGuests })),
    }).flatMap((t) => all(t).filter((x) => x.tag === 'ss-choice-cards')).flatMap((t) => t.props?.['items'] as { title: string; lines: string[] }[]);
    expect(cards.length).toBe(ROOMS.length);

    for (const room of ROOMS) {
      const page = original(room.id);
      expect(page.price, `${room.id}: the original page has a price`).not.toBe('');
      expect(cards.find((c) => c.title === page.name)?.lines[0], `${room.id} price a night`).toBe(page.price);

      const detail = draw('room_details', 'get_room_details', {
        id: room.id, name: page.name, floor: room.floor, breakfast: 'Included', cancellationTerm: 'T.nonRefundable', cleaningFee: room.cleaningFee,
      }).flatMap((t) => all(t).filter((x) => x.tag === 'ss-text-block').map((x) => x.attrs['text']));
      expect(detail, `${room.id} cleaning fee`).toContain(page.cleaning);
    }
  });
});
