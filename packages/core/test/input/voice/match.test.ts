// matchUtterance (technical-doc §5.7): sure presses, unsure asks, nothing matches nothing.
import { describe, expect, it } from 'vitest';
import { matchUtterance, ordinalOf } from '../../../src/input/voice/match';
import { tokens } from '../../../src/input/voice/text';
import type { Candidate } from '../../../src/input/voice/types';
import { DETAILS, LEX, REVIEW, ROOMS, button, choose } from './fixtures';

const m = (said: string, screen: readonly Candidate[]) => matchUtterance(said, screen, LEX);
const pressed = (said: string, screen: readonly Candidate[]): string | undefined => {
  const r = m(said, screen);
  return r.kind === 'press' ? r.candidate.label : undefined;
};

describe('labels', () => {
  it.each([
    ['Choose Garden room', 'Choose Garden room'],
    ['garden room', 'Choose Garden room'],
    ['Garden Room.', 'Choose Garden room'],
    ['I would like the sea view room please', 'Choose Sea view room'],
    ['pick the courtyard room', 'Choose Courtyard room'],
    ['back', 'Back'],
  ])('%j presses %s', (said, label) => expect(pressed(said, ROOMS)).toBe(label));

  it('says nothing for words that are not on the screen', () => {
    for (const said of ['banana', 'tuesday', 'open the pod bay doors', '   ', '']) expect(m(said, ROOMS).kind).toBe('none');
  });

  it('numbers said as words match numbers in a label', () => {
    const rooms = [choose(1, 'Choose room 2'), choose(2, 'Choose room 3')];
    expect(pressed('room two', rooms)).toBe('Choose room 2');
    expect(pressed('choose room 3', rooms)).toBe('Choose room 3');
  });

  it('an empty screen can only give a command, a question or nothing', () => {
    expect(m('garden room', []).kind).toBe('none');
    expect(m('back', []).kind).toBe('none');
  });
});

describe('ordinals', () => {
  it.each([
    ['first', 'Choose Garden room'], ['the second one', 'Choose Sea view room'], ['number 3', 'Choose Courtyard room'],
    ['2', 'Choose Sea view room'], ['two', 'Choose Sea view room'], ['third', 'Choose Courtyard room'], ['the last one', 'Choose Courtyard room'],
    ['option one', 'Choose Garden room'], ['1st', 'Choose Garden room'],
  ])('%j presses %s', (said, label) => expect(pressed(said, ROOMS)).toBe(label));

  it('counts only the options, so Back is never "the last one"', () => {
    expect(pressed('last', ROOMS)).toBe('Choose Courtyard room');
  });

  it('an option that is not there is nothing (fourth of three, number 9)', () => {
    expect(m('fourth', ROOMS).kind).toBe('none');
    expect(m('number 9', ROOMS).kind).toBe('none');
    expect(m('first', [button('back', 'Back')]).kind).toBe('none');
  });

  it('ordinalOf reads the whole utterance only, and rejects a clash', () => {
    const o = (s: string) => ordinalOf(tokens(s), LEX);
    expect([o('first'), o('the second one'), o('last'), o('3'), o('number two')]).toEqual([1, 2, 'last', 3, 2]);
    expect([o('first two'), o('second 3'), o('2 3'), o('garden first'), o('zero'), o('')]).toEqual([undefined, undefined, undefined, undefined, undefined, undefined]);
  });
});

describe('unsure, and two that are too close, ask instead of acting', () => {
  it('one word of a longer label is only a guess: "Did you mean"', () => {
    const r = m('garden', [choose(1, 'Choose Garden room')]);
    expect(r.kind).toBe('ask');
    if (r.kind === 'ask') expect(r.score).toBeLessThan(0.72);
  });

  it('a near-miss in sound plus one right word asks, it does not act', () => {
    expect(m('gardin room', ROOMS).kind).toBe('ask');
  });

  it('two labels the words fit equally ask which, in screen order', () => {
    const r = m('garden', [choose(1, 'Choose Garden room'), choose(2, 'Choose Garden suite')]);
    expect(r.kind).toBe('ask-which');
    if (r.kind === 'ask-which') expect(r.candidates.map((c) => c.label)).toEqual(['Choose Garden room', 'Choose Garden suite']);
  });

  it('two identical labels never act', () => {
    expect(m('choose garden room', [choose(1, 'Choose Garden room'), choose(2, 'Choose Garden room')]).kind).toBe('ask-which');
  });

  it('a sure match beside a similar one still acts when it wins by the margin', () => {
    expect(pressed('garden room', [choose(1, 'Choose Garden room'), choose(2, 'Choose Garden suite')])).toBe('Choose Garden room');
  });

  it('sound alone never even asks', () => {
    expect(m('gardn', [choose(1, 'Garden')]).kind).toBe('none');
  });
});

describe('closed commands and questions', () => {
  it.each([
    ['help', 'help'], ['help me', 'help'], ['what can I say', 'help'], ['repeat', 'repeat'], ['say that again', 'repeat'], ['pause', 'pause'], ['show original', 'pause'],
  ])('%j is the command %s', (said, name) => expect(m(said, ROOMS)).toEqual({ kind: 'command', intent: { kind: name } }));

  it('a command needs the whole utterance: "pause the garden room" is not a command', () => {
    expect(m('pause the garden room', ROOMS).kind).not.toBe('command');
  });

  it.each(['is the garden room refundable', 'What does the sea view room cost', 'does it have a pool', 'garden room?', 'can you tell me about the courtyard room'])(
    '%j goes to the Concierge and chooses nothing',
    (said) => expect(m(said, ROOMS)).toEqual({ kind: 'question', text: said.trim() }),
  );

  it('a label that is itself a question is still a label when said whole', () => {
    expect(pressed('is this correct', [button('activate', 'Is this correct')])).toBe('Is this correct');
  });

  // Counterexamples fast-check found in the "case, punctuation and please" property (seeds 90477993, -2145037923).
  it.each([
    ['is', 'is, please.'],
    ['what', 'what, please.'],
    ['is this correct', 'Is this correct please'],
  ])('label %j said politely (%j) is still the label, not a question', (label, said) => {
    const screen = [choose(1, label)];
    expect(m(said, screen)).toEqual(m(label, screen));
    expect(pressed(said, screen)).toBe(label);
  });

  it('but with a "?" the label must be the bare words: a question mark makes it a question', () => {
    expect(m('garden room, please?', ROOMS).kind).toBe('question');
  });
});

describe('only what is visible answers, and a confirm-bearing control only to its own name', () => {
  it('"go back" and "previous" press Back when there is a Back button, and nothing when there is not', () => {
    expect(pressed('go back', DETAILS)).toBe('Back');
    expect(pressed('previous', DETAILS)).toBe('Back');
    expect(m('go back', [choose(1, 'Choose Garden room')]).kind).toBe('none');
  });

  it('a synonym for the primary button works on a plain button', () => {
    expect(pressed('continue', DETAILS)).toBe('Save and go on');
  });

  it('but never on a button that asks for a confirmation', () => {
    expect(m('continue', REVIEW).kind).toBe('none');
    expect(m('go on', REVIEW).kind).toBe('none');
    expect(m('next', REVIEW).kind).toBe('none');
  });

  it('the irreversible button answers to its own label', () => {
    expect(pressed('book this room', REVIEW)).toBe('Book this room');
    expect(pressed('book room', REVIEW)).toBe('Book this room');
    expect(m('book', REVIEW).kind).toBe('ask'); // one word of three
  });

  it('"more" and "next page" press the page button', () => {
    const screen = [button('more', 'Show the rest'), button('back', 'Back')];
    expect(pressed('next page', screen)).toBe('Show the rest');
  });
});

describe('limits and determinism', () => {
  it('a transcript longer than VOICE_MAX_CHARS is nothing', () => {
    expect(m('garden room '.repeat(60), ROOMS).kind).toBe('none');
  });

  it('the same words on the same screen always give the same answer', () => {
    for (const said of ['garden room', 'second', 'is it free', 'gardin', 'help']) expect(m(said, ROOMS)).toEqual(m(said, ROOMS));
  });

  it('is total on odd input', () => {
    for (const said of ['?', '!!!', '1 2 3 4 5 6 7 8 9 10', '\u0000', 'कमरा', '😀', 'a'.repeat(399)]) expect(() => m(said, ROOMS)).not.toThrow();
  });
});
