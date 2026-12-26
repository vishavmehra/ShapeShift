// NEW-1: voice answers the runtime's confirmation, so a wrong guess of the recognizer must never confirm an irreversible
// action, and a no must be easy to say. What a recognizer does to "confirm" and to the dialog's own accept label (a
// near sound, an extra word, a split word, a plural) is tried against the real ladder: none of it accepts; the exact
// phrase does; any stop word anywhere declines and beats everything else in the same utterance.
import { describe, expect, it } from 'vitest';
import { START, ladderStep, type LadderState } from '../../../src/input/voice/ladder';
import type { Move } from '../../../src/input/voice/types';
import { DIALOG, LEX, REVIEW } from './fixtures';

const env = { lexicon: LEX };
const OPEN: LadderState = { mode: 'confirming', lastId: 0, dialog: DIALOG };

/** What the ladder does with these words while the dialog is open. */
function answer(text: string): Move {
  return ladderStep(env, OPEN, { type: 'heard', utterance: { id: 1, text }, screen: REVIEW }).move;
}

describe('accept is strict', () => {
  it.each([
    'confirm', 'Confirm.', 'CONFIRM!', 'yes confirm', 'i confirm', 'Yes, go ahead', 'yes go ahead.',
  ])('"%s" accepts', (words) => {
    expect(answer(words)).toEqual({ do: 'accept' });
  });

  // What a speech model plausibly writes for "confirm", and the nearby words a visitor could say by accident.
  it.each([
    'confirmed', 'confirms', 'confirming', 'confirmation', 'conform', 'con firm', 'can firm', 'come firm', 'confirm it', 'confirm please',
    'confirm that', 'we confirm', 'i confirmed', 'confirm confirm', 'to confirm', 'firm', 'con', 'infirm', 'confer', 'conform it', 'inform',
  ])('"%s" does not accept: it only says how to confirm', (words) => {
    expect(answer(words)).toEqual({ do: 'prompt', key: 'input.voice.confirm.prompt', with: [DIALOG.accept] });
  });

  it.each([
    'yes', 'yeah', 'yep', 'ok', 'okay', 'sure', 'yes please', 'go ahead', 'go', 'ahead', 'yes go', 'yes ahead', 'yes go ahead and book it',
    'yes go ahead please', 'so yes go ahead', 'book it', 'do it', 'yes yes', 'yess go ahead', 'yes go a head', 'yes go head', 'yes goat head',
  ])('"%s" does not accept: a yes, or the accept label with something added or changed, is not the phrase', (words) => {
    expect(answer(words).do).toBe('prompt');
  });

  it('nothing, or only noise, does not accept and does not decline either', () => {
    for (const words of ['', ' ', '...', 'um', 'uh', 'hm']) expect(answer(words).do).toBe('prompt');
  });

  it('a very long transcript is read as nothing (the matcher\u2019s own limit), so it cannot hide a confirm', () => {
    expect(answer(`${'blah '.repeat(200)}confirm`).do).toBe('prompt');
  });
});

describe('decline is easy, and wins', () => {
  it.each([
    'no', 'No.', 'nope', 'nah', 'cancel', 'stop', 'wait', 'not', 'dont', 'back', 'no thanks', 'no thank you', 'No, go back', 'go back',
  ])('"%s" declines', (words) => {
    expect(answer(words)).toEqual({ do: 'decline' });
  });

  it.each([
    'confirm no', 'no confirm', 'confirm wait', 'wait confirm', 'yes confirm not', 'not confirm', 'confirm stop', 'stop yes go ahead',
    'yes go ahead no', 'no yes go ahead', 'i do not confirm', 'dont confirm', 'cancel confirm', 'confirm back',
  ])('"%s" declines: a stop word anywhere beats the accept words', (words) => {
    expect(answer(words)).toEqual({ do: 'decline' });
  });

  it('a no that is misheard as a near word does not decline, and does not accept either: nothing is lost, it only asks again', () => {
    for (const words of ['know', 'now', 'oh', 'low', 'go']) expect(answer(words).do).toBe('prompt');
  });
});

describe('one utterance, one rung, and it is the visitor\u2019s own', () => {
  it('the press that opens the dialog and the accept are two utterances: "book this room confirm" in idle only presses', () => {
    const r = ladderStep(env, START, { type: 'heard', utterance: { id: 1, text: 'book this room confirm' }, screen: REVIEW });
    expect(r.move.do).not.toBe('accept');
    expect(r.state.mode).not.toBe('confirming'); // only the port\u2019s dialog event can open the confirming rung
  });

  it('the same utterance heard twice (a replay) does not accept; and speech heard over our own voice counts for nothing', () => {
    const first = ladderStep(env, OPEN, { type: 'heard', utterance: { id: 5, text: 'confirm' }, screen: REVIEW });
    expect(first.move).toEqual({ do: 'accept' });
    const again = ladderStep(env, { mode: 'confirming', lastId: 5, dialog: DIALOG }, { type: 'heard', utterance: { id: 5, text: 'confirm' }, screen: REVIEW });
    expect(again.move).toEqual({ do: 'ignore' });
    const echo = ladderStep(env, OPEN, { type: 'heard', utterance: { id: 6, text: 'confirm', overSpeech: true }, screen: REVIEW });
    expect(echo.move).toEqual({ do: 'ignore' });
  });
});
