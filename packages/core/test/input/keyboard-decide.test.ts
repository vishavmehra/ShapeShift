// decideKey (input/keyboard/decide.ts): native first. The table in the file header is the whole
// list of what the adapter does; every other key must pass untouched (so nothing is ever trapped).
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { decideKey, type KeyFacts, type KeyScene } from '../../src/input/keyboard/decide';

const key = (k: string, over: Partial<KeyFacts> = {}): KeyFacts => ({
  key: k, repeat: false, composing: false, ctrl: false, alt: false, meta: false, shift: false, ...over,
});
const scene = (over: Partial<KeyScene> = {}): KeyScene => ({ activator: false, textEntry: false, choiceGroup: false, ...over });
const scenes = fc.record({ activator: fc.boolean(), textEntry: fc.boolean(), choiceGroup: fc.boolean() });
const mods = fc.record({ ctrl: fc.boolean(), alt: fc.boolean(), meta: fc.boolean(), shift: fc.boolean(), repeat: fc.boolean(), composing: fc.boolean() });

describe('held Enter or Space', () => {
  it.each(['Enter', ' '])('%j held on a button-like control is held off', (k) => {
    expect(decideKey(key(k, { repeat: true }), scene({ activator: true }))).toEqual({ do: 'hold-off' });
  });

  it.each(['Enter', ' '])('the first %j press is only noted, never held off', (k) => {
    expect(decideKey(key(k), scene({ activator: true }))).toEqual({ do: 'note' });
    expect(decideKey(key(k, { shift: true }), scene({ activator: true }))).toEqual({ do: 'note' });
  });

  it('a held key on something that is not a control passes, so the page still scrolls', () => {
    expect(decideKey(key(' ', { repeat: true }), scene())).toEqual({ do: 'pass' });
    expect(decideKey(key('Enter', { repeat: true }), scene({ textEntry: true }))).toEqual({ do: 'pass' });
  });

  it('with Ctrl, Alt or Meta it is not ours (a screen-reader or browser chord)', () => {
    for (const m of ['ctrl', 'alt', 'meta'] as const) {
      expect(decideKey(key('Enter', { [m]: true, repeat: true }), scene({ activator: true }))).toEqual({ do: 'pass' });
      expect(decideKey(key(' ', { [m]: true }), scene({ activator: true }))).toEqual({ do: 'pass' });
    }
  });
});

describe('digits in a choice group', () => {
  it.each([1, 2, 3, 4, 5, 6, 7, 8, 9])('%i jumps to option %i', (n) => {
    expect(decideKey(key(String(n)), scene({ choiceGroup: true, activator: true }))).toEqual({ do: 'jump', n });
  });

  it('only while focus is in a choice group', () => {
    expect(decideKey(key('2'), scene({ activator: true }))).toEqual({ do: 'pass' });
  });

  it('never in a text field, a select or a stepper', () => {
    expect(decideKey(key('2'), scene({ choiceGroup: true, textEntry: true }))).toEqual({ do: 'pass' });
  });

  it('never with a modifier, held, or while an input method is composing', () => {
    const inGroup = scene({ choiceGroup: true });
    for (const over of [{ ctrl: true }, { alt: true }, { meta: true }, { shift: true }, { repeat: true }, { composing: true }]) {
      expect(decideKey(key('2', over), inGroup)).toEqual({ do: 'pass' });
    }
  });

  it('0 and the other characters are not digits 1 to 9', () => {
    for (const k of ['0', 'a', '!', '10', '']) expect(decideKey(key(k), scene({ choiceGroup: true }))).toEqual({ do: 'pass' });
  });
});

describe('native keys are never taken over (property)', () => {
  const NATIVE = ['Tab', 'Escape', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End', 'PageUp', 'PageDown', 'Backspace', 'Delete', 'F6', 'F10', 'ContextMenu', 'Insert', 'CapsLock'];

  it('Tab, Esc, arrows and the other navigation keys always pass, with any modifiers, in any scene', () => {
    fc.assert(fc.property(fc.constantFrom(...NATIVE), mods, scenes, (k, m, s) => decideKey(key(k, m), s).do === 'pass'));
  });

  it('any letter or symbol always passes (no single-character shortcut, WCAG 2.1.4)', () => {
    fc.assert(
      fc.property(fc.string({ minLength: 1, maxLength: 1 }).filter((c) => !/[1-9 ]/.test(c)), mods, scenes, (k, m, s) => decideKey(key(k, m), s).do === 'pass'),
    );
  });

  it('a decision other than pass needs Enter, Space or a digit 1 to 9', () => {
    fc.assert(
      fc.property(fc.oneof(fc.constantFrom('Enter', ' ', ...'123456789'), fc.string({ maxLength: 3 })), mods, scenes, (k, m, s) => {
        const d = decideKey(key(k, m), s);
        return d.do === 'pass' || k === 'Enter' || k === ' ' || /^[1-9]$/.test(k);
      }),
    );
  });

  it('hold-off needs a repeat and a control; jump needs a choice group and no text field', () => {
    fc.assert(
      fc.property(fc.constantFrom('Enter', ' ', ...'123456789'), mods, scenes, (k, m, s) => {
        const d = decideKey(key(k, m), s);
        if (d.do === 'hold-off') return m.repeat && s.activator && !m.ctrl && !m.alt && !m.meta && !m.composing;
        if (d.do === 'jump') return s.choiceGroup && !s.textEntry && !m.ctrl && !m.alt && !m.meta && !m.shift && !m.repeat && d.n === Number(k);
        return true;
      }),
    );
  });
});
