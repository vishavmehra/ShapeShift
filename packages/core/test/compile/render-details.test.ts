// Catalog 0.4.0: a list row may carry "More about this room" (`RowTemplate.details`, design-doc §28). The text is
// rendered from copy keys and the row's own `details` record (the shell joined it in, room-details.ts); a row with
// no such data is still a plain row, never a fault. Nothing here writes a string (I4): every line is a copy key or a
// value bound from the data.
import { describe, expect, it } from 'vitest';
import { renderPlan } from '../../src/compile/render';
import type { RenderEnv, Tree } from '../../src/compile/render';
import { createDataStore } from '../../src/data/store';
import { buildCopyTable } from '../../src/text/tables';
import type { CopyTableFile, JsonValue, ScreenNode } from '../../src/types';
import { glossary } from '../text/glossary';
import { node, planOf } from './fixtures';

const file = {
  meta: { locale: 'en-IN', version: 1 },
  'step.title': { text: 'Your room' },
  'room.legend': { text: 'Choose a room' },
  'room.row': { text: '⟦P1⟧, sleeps ⟦N1⟧', params: ['name', 'maxGuests'] },
  'room.more': { text: 'More about ⟦P1⟧', params: ['name'] },
  'room.floor': { text: 'Floor ⟦N1⟧', params: ['floor'] },
} as unknown as CopyTableFile;
const built = buildCopyTable(file);
if (!built.ok) throw new Error('fixture table must build');

const rooms = (list: readonly JsonValue[]): RenderEnv => {
  const data = createDataStore();
  data.put('search_rooms' as never, { rooms: list });
  return { copy: built.ok ? built.table : (undefined as never), glossary, locale: 'en-IN', data, currencyOf: () => undefined };
};
const list = (details: boolean): ScreenNode =>
  node({
    c: 'ss-choice-list', legend: 'room.legend', bind: { field: 'room' }, items_from: '$data.search_rooms.rooms',
    item: {
      value: '$item.id', label: 'room.row',
      ...(details ? { details: { text: 'room.more', lines: ['$item.breakfast', 'room.floor', '$item.accessibility'] } } : {}),
    },
  });
const draw = (n: ScreenNode, env: RenderEnv): Tree => {
  const r = renderPlan(planOf([node({ c: 'ss-heading', level: 1, text: 'step.title' }), n]), env);
  if (!r.ok) throw new Error(r.errors.map((e) => e.detail).join('; '));
  return r.value;
};
const itemsOf = (t: Tree): readonly Record<string, unknown>[] => {
  const found = (t.children ?? []).find((c) => c.tag === 'ss-choice-list');
  return (found?.props?.['items'] ?? []) as readonly Record<string, unknown>[];
};

const GARDEN = { id: 'garden', name: 'Garden room', maxGuests: 2, details: { name: 'Garden room', floor: 1, breakfast: 'Breakfast is included', accessibility: ['Step-free entrance', 'Roll-in shower'] } };
const SEA = { id: 'sea', name: 'Sea view room', maxGuests: 3 };

describe('render: a list row with details', () => {
  it('shows the disclosure of the row that has details, built from copy keys and the details record', () => {
    const [row] = itemsOf(draw(list(true), rooms([GARDEN as unknown as JsonValue])));
    expect(row).toMatchObject({
      value: 'garden',
      label: 'Garden room, sleeps 2',
      details: { text: 'More about Garden room', lines: ['Breakfast is included', 'Floor 1', 'Step-free entrance', 'Roll-in shower'] },
    });
  });

  it('leaves a row whose details never arrived as a plain row (no fault, no empty disclosure)', () => {
    const [garden, sea] = itemsOf(draw(list(true), rooms([GARDEN, SEA] as unknown as JsonValue[])));
    expect(garden?.['details']).toBeDefined();
    expect(sea).toEqual({ value: 'sea', label: 'Sea view room, sleeps 3' });
  });

  it('adds nothing when the template has no details, even if the data carries them', () => {
    const [row] = itemsOf(draw(list(false), rooms([GARDEN as unknown as JsonValue])));
    expect(row).toEqual({ value: 'garden', label: 'Garden room, sleeps 2' });
  });

  it('fails closed when a line names a value the details do not have (never a blank line)', () => {
    const bare = { id: 'x', name: 'X', maxGuests: 1, details: { name: 'X' } };
    const r = renderPlan(planOf([node({ c: 'ss-heading', level: 1, text: 'step.title' }), list(true)]), rooms([bare as unknown as JsonValue]));
    expect(r.ok).toBe(false);
  });
});
