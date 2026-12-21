/**
 * D-92: money and commitment copy must carry `noModel: true`, or the table is refused. The key
 * prefixes are fixed; keys bound to a write or irreversible action are added when the caller
 * passes the actions' effects. Positive and negative, then the real engine and hotel tables.
 */
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { NO_MODEL_PREFIXES, buildCopyTable } from '../../src/text/tables';
import type { CopyTableFile, Effect } from '../../src/types';
import { engineCopy, hotelCopy } from '../flow/copy-tables';
import { hotelActions } from '../flow/hotel';

const file = (entries: Record<string, unknown>): CopyTableFile =>
  ({ meta: { locale: 'en-IN', version: 1 }, ...entries }) as unknown as CopyTableFile;
const faults = (f: CopyTableFile, effects?: ReadonlyMap<string, Effect>): string[] => {
  const r = buildCopyTable(f, effects === undefined ? {} : { effects });
  return r.ok ? [] : r.errors.map((e) => e.detail);
};
const need = (key: string): string => `${key}: money or commitment copy needs noModel: true`;

describe('buildCopyTable: noModel for money and commitment copy', () => {
  it('refuses a key under each policy prefix that lacks the flag, and names it', () => {
    for (const p of NO_MODEL_PREFIXES) {
      expect(faults(file({ [`${p}thing`]: { text: 'Words' } }))).toEqual([need(`${p}thing`)]);
      expect(faults(file({ [`${p}thing`]: { text: 'Words', noModel: false } }))).toEqual([need(`${p}thing`)]);
    }
  });

  it('accepts the same keys with noModel: true, and keys outside the prefixes without it (positive)', () => {
    for (const p of NO_MODEL_PREFIXES) expect(faults(file({ [`${p}thing`]: { text: 'Words', noModel: true } }))).toEqual([]);
    expect(faults(file({ 'step.title': { text: 'Where to?' }, 'field.optional': { text: '(optional)' } }))).toEqual([]);
  });

  it('applies to the .plain and .one variants too (each key is judged on its own)', () => {
    const f = file({ 'review.dates': { text: 'x', noModel: true }, 'review.dates.plain': { text: 'x' }, 'review.dates.one': { text: 'x' } });
    expect(faults(f)).toEqual([need('review.dates.plain'), need('review.dates.one')]);
  });

  it('property: any policy key without the flag fails; with it, passes', () => {
    fc.assert(
      fc.property(fc.constantFrom(...NO_MODEL_PREFIXES), fc.stringMatching(/^[a-z][a-zA-Z0-9]{0,8}$/), (p, rest) => {
        const key = `${p}${rest}`;
        return faults(file({ [key]: { text: 'x' } })).length === 1 && faults(file({ [key]: { text: 'x', noModel: true } })).length === 0;
      }),
    );
  });

  describe('keys bound to a write or irreversible action (effects given)', () => {
    const effects = new Map<string, Effect>([['search_rooms', 'read'], ['hold_room', 'write'], ['book_room', 'irreversible']]);
    const entry = (boundTo: string, noModel?: boolean) => ({ text: 'Go', boundTo, ...(noModel === undefined ? {} : { noModel }) });

    it('refuses an unflagged label of a write or irreversible action', () => {
      expect(faults(file({ 'action.hold_room.label': entry('hold_room') }), effects)).toEqual([need('action.hold_room.label')]);
      expect(faults(file({ 'action.book_room.label': entry('book_room') }), effects)).toEqual([need('action.book_room.label')]);
    });

    it('accepts them flagged, and a read action unflagged (positive)', () => {
      expect(faults(file({ 'action.hold_room.label': entry('hold_room', true), 'action.book_room.label': entry('book_room', true) }), effects)).toEqual([]);
      expect(faults(file({ 'action.search_rooms.label': entry('search_rooms') }), effects)).toEqual([]);
    });

    it('is judged only when the caller passes effects, and an unknown action is not guessed', () => {
      expect(faults(file({ 'action.hold_room.label': entry('hold_room') }))).toEqual([]);
      expect(faults(file({ 'action.ghost.label': entry('ghost') }), effects)).toEqual([]);
    });
  });

  it('the engine copy table passes', () => {
    expect(faults(engineCopy as unknown as CopyTableFile)).toEqual([]);
  });

  it('the hotel copy table passes with the hotel effects once its money and commitment keys are flagged', () => {
    const effects = new Map(hotelActions.map((a) => [a.name, a.effect] as const));
    expect(faults(hotelCopy as unknown as CopyTableFile, effects)).toEqual([]);
  });
});
