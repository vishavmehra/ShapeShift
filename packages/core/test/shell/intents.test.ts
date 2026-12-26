// What a press carries from the shown screen (shell/intents.ts). DOM-free fakes: the real elements are proven
// in the browser by the gate and the catalog suites. The radio list of lean mode never fires `ss-choose` (that is
// the immediate list and the cards): its answer is read when the visitor presses Continue.
import { describe, expect, it } from 'vitest';
import { listenForTaps, valuesIn } from '../../src/shell/intents';
import type { Tap } from '../../src/shell/surface';

interface FakeField {
  readonly tagName: string;
  readonly value: unknown;
  readonly attrs?: Readonly<Record<string, string>>;
}
const el = (field: string, f: FakeField) => ({
  tagName: f.tagName,
  value: f.value,
  getAttribute: (n: string) => (n === 'data-ss-field' ? field : (f.attrs?.[n] ?? null)),
});
const root = (fields: Record<string, FakeField>): ParentNode =>
  ({ querySelectorAll: () => Object.entries(fields).map(([k, f]) => el(k, f)) }) as unknown as ParentNode;

describe('valuesIn', () => {
  it('reads typed text, a stepper and a date', () => {
    expect(
      valuesIn(root({ guestName: { tagName: 'SS-TEXT', value: 'Asha' }, nights: { tagName: 'SS-STEPPER', value: '2' }, checkIn: { tagName: 'SS-DATE', value: '2027-02-01' } })),
    ).toEqual({ guestName: 'Asha', nights: '2', checkIn: '2027-02-01' });
  });

  it('reads the checked radio of a radio list (lean mode), and "" when none is checked so the shell can say it is needed', () => {
    expect(valuesIn(root({ room: { tagName: 'SS-CHOICE-LIST', value: 'garden' } }))).toEqual({ room: 'garden' });
    expect(valuesIn(root({ room: { tagName: 'SS-CHOICE-LIST', value: '' } }))).toEqual({ room: '' });
    expect(valuesIn(root({ room: { tagName: 'SS-CHOICE-LIST', value: 'garden', attrs: { mode: 'radio' } } }))).toEqual({ room: 'garden' });
  });

  it('leaves out what answers through `ss-choose`: an immediate list and choice cards', () => {
    expect(valuesIn(root({ room: { tagName: 'SS-CHOICE-LIST', value: '', attrs: { mode: 'immediate' } } }))).toEqual({});
    expect(valuesIn(root({ room: { tagName: 'SS-CHOICE-CARDS', value: undefined } }))).toEqual({});
  });
});

type Listener = (event: unknown) => void;
const fakeRoot = () => {
  const listeners = new Map<string, Listener>();
  const host = { addEventListener: (type: string, fn: Listener) => void listeners.set(type, fn), querySelectorAll: () => [] } as unknown as HTMLElement;
  return { host, fire: (type: string, event: unknown) => listeners.get(type)?.(event) };
};
/** An element whose `closest` finds the attributes asked for. */
const target = (attrs: Record<string, string>) => ({ closest: (sel: string) => (Object.keys(attrs).some((a) => sel.includes(a)) ? { getAttribute: (n: string) => attrs[n] ?? null } : null) });

describe('ss-choose', () => {
  const tapsOf = (event: unknown): Tap[] => {
    const taps: Tap[] = [];
    const t = fakeRoot();
    listenForTaps(t.host, (tap) => taps.push(tap));
    t.fire('ss-choose', event);
    return taps;
  };

  it('a card with a field is a tap with that field and the chosen value', () => {
    expect(tapsOf({ target: target({ 'data-ss-field': 'room' }), detail: { value: 'garden' } })).toEqual([{ action: '$flow.choose', values: { room: 'garden' } }]);
  });

  it('a card with no field (a peer\'s choice, D-149) reaches the shell as a choose with the option id, not dropped', () => {
    expect(tapsOf({ target: target({}), detail: { value: 2 } })).toEqual([{ action: '$flow.choose', arg: '2' }]);
  });

  it('a value that is neither text nor a number is no tap', () => {
    expect(tapsOf({ target: target({}), detail: { value: { id: 1 } } })).toEqual([]);
    expect(tapsOf({ target: target({}), detail: {} })).toEqual([]);
  });
});

describe('click', () => {
  const clicked = (attrs: Record<string, string>, inUndo: boolean): Tap[] => {
    const taps: Tap[] = [];
    const t = fakeRoot();
    listenForTaps(t.host, (tap) => taps.push(tap));
    const button = { getAttribute: (n: string) => attrs[n] ?? null, closest: (sel: string) => (sel === 'ss-undo' && inUndo ? {} : null) };
    t.fire('click', { target: { closest: (sel: string) => (sel.includes('data-ss-action') ? button : null) } });
    return taps;
  };
  it('Undo carries no values, so empty fields on a later screen cannot block the release (S-11)', () => {
    expect(clicked({ 'data-ss-action': 'release_hold' }, true)).toEqual([{ action: '$flow.release_hold' }]);
  });
  it('the same action name outside ss-undo is an ordinary tap with the screen values', () => {
    expect(clicked({ 'data-ss-action': 'continue' }, false)).toEqual([{ action: '$flow.continue', values: {} }]);
  });
  it('back and More time carry no values', () => {
    expect(clicked({ 'data-ss-action': 'back' }, false)).toEqual([{ action: '$flow.back' }]);
    expect(clicked({ 'data-ss-action': 'extend' }, false)).toEqual([{ action: '$flow.extend' }]);
  });
});
