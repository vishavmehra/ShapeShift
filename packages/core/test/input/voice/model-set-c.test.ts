// Moonshine sample set C, the text half (docs/models.md §9A; gap T-451): what the matcher and the ladder do with each sample utterance ONCE
// the recognizer has written it down. The audio half (four speakers, the noisy room, the word error rate) needs recordings and is not here.
// The rule that never bends (R3): a doubtful or ambiguous utterance never presses and never accepts; it asks.
import { describe, expect, it } from 'vitest';
import { START, ladderStep, type LadderEvent } from '../../../src/input/voice/ladder';
import type { Candidate, Move } from '../../../src/input/voice/types';
import { LEX, button, choose } from './fixtures';

/** C-01 to C-04: "Garden room, Sea view room, Harbour suite". */
const ROOMS: readonly Candidate[] = [
  choose(1, 'Choose Garden room', 'write'),
  choose(2, 'Choose Sea view room', 'write'),
  choose(3, 'Choose Harbour suite', 'write'),
  button('back', 'Back'),
];
/** C-05, C-06: "Yes, No" as two options on a screen (not the runtime's confirm dialog). */
const YES_NO: readonly Candidate[] = [choose(1, 'Yes'), choose(2, 'No')];

const heard = (text: string, screen: readonly Candidate[]): LadderEvent => ({ type: 'heard', utterance: { id: 1, text }, screen });
const move = (text: string, screen: readonly Candidate[]): Move => ladderStep({ lexicon: LEX }, START, heard(text, screen)).move;
/** The labels a move names: the one it presses, the one it asks about, or the pair it asks to choose between. */
function named(m: Move): string[] {
  if (m.do === 'press') return [m.candidate.label];
  if (m.do === 'prompt') return m.with.filter((w) => ROOMS.some((c) => c.label === w) || YES_NO.some((c) => c.label === w));
  return [];
}

describe('set C (docs/models.md §9A), after transcription', () => {
  it('C-01 "garden" is the Garden room: pressed, or asked about, and never another room', () => {
    const m = move('garden', ROOMS);
    expect(['press', 'prompt']).toContain(m.do);
    expect(named(m)).toEqual(['Choose Garden room']);
  });

  it('C-02 "the second one" presses the Sea view room', () => {
    expect(move('the second one', ROOMS)).toEqual({ do: 'press', candidate: ROOMS[1] });
  });

  it('C-03 "harbour" is the Harbour suite or a question about it, never another room (a noisy room costs a question, not a booking)', () => {
    const m = move('harbour', ROOMS);
    expect(['press', 'prompt']).toContain(m.do);
    expect(named(m)).toEqual(['Choose Harbour suite']);
  });

  it('C-04 "garden... no, harbour" is ambiguous: nothing is pressed and nothing is accepted', () => {
    const m = move('garden... no, harbour', ROOMS);
    expect(m.do).not.toBe('press');
    expect(m.do).not.toBe('accept');
  });

  it('C-05 "yeah" on a Yes/No screen never presses "No" and never accepts a dialog (a spoken yes is never a bare confirmation, R3)', () => {
    const m = move('yeah', YES_NO);
    expect(m.do).not.toBe('accept');
    if (m.do === 'press') expect(m.candidate.label).toBe('Yes');
  });

  it('C-06 "is breakfast included" is a question: it goes to the Concierge and presses nothing', () => {
    expect(move('is breakfast included', YES_NO)).toEqual({ do: 'say', text: 'is breakfast included' });
    expect(move('is breakfast included', ROOMS).do).toBe('say');
  });
});
