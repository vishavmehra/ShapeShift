// The confirm ladder (input/voice/ladder.ts): examples of each rung and of every way to climb too fast.
import { describe, expect, it } from 'vitest';
import { START, ladderStep, type DialogView, type LadderEvent, type LadderState } from '../../../src/input/voice/ladder';
import type { Candidate, Move } from '../../../src/input/voice/types';
import { DIALOG, LEX, REVIEW, ROOMS, button, choose } from './fixtures';

const env = { lexicon: LEX };

/** Feeds events in order; returns every move, and the last state. */
function run(events: readonly LadderEvent[], from: LadderState = START): { moves: Move[]; state: LadderState } {
  let state = from;
  const moves: Move[] = [];
  for (const e of events) {
    const r = ladderStep(env, state, e);
    state = r.state;
    moves.push(r.move);
  }
  return { moves, state };
}
const hear = (id: number, text: string, screen: readonly Candidate[] = ROOMS, overSpeech?: boolean): LadderEvent => ({
  type: 'heard',
  utterance: { id, text, ...(overSpeech === undefined ? {} : { overSpeech }) },
  screen,
});
const open = (dialog: DialogView = DIALOG): LadderEvent => ({ type: 'dialog', dialog });
const close: LadderEvent = { type: 'dialog', dialog: null };
const last = (moves: readonly Move[]): Move => moves[moves.length - 1] as Move;
const kinds = (moves: readonly Move[]): string[] => moves.map((m) => m.do);

describe('idle', () => {
  it('a sure match presses; a question goes to the Concierge; a command is a command', () => {
    expect(last(run([hear(1, 'second one')]).moves)).toEqual({ do: 'press', candidate: ROOMS[1] });
    expect(last(run([hear(1, 'is the sea view room quiet?')]).moves)).toEqual({ do: 'say', text: 'is the sea view room quiet?' });
    expect(last(run([hear(1, 'help')]).moves)).toEqual({ do: 'command', intent: { kind: 'help' } });
  });

  it('nothing close gives the gentle prompt and keeps no words', () => {
    const { moves, state } = run([hear(1, 'banana')]);
    expect(last(moves)).toEqual({ do: 'prompt', key: 'input.voice.none', with: [] });
    expect(state).toEqual({ mode: 'idle', lastId: 1 });
  });

  it('a yes or a confirm phrase with no dialog open does nothing (accept needs the port to say a dialog is open)', () => {
    for (const said of ['yes', 'yes go ahead', 'confirm']) expect(last(run([hear(1, said)]).moves).do).not.toBe('accept');
  });
});

describe('asking: unsure, so ask', () => {
  const one: readonly Candidate[] = [choose(1, 'Choose Garden room'), button('back', 'Back')];

  it('asks, and "yes" presses what was asked', () => {
    const { moves } = run([hear(1, 'garden', one), hear(2, 'yes', one)]);
    expect(moves[0]).toEqual({ do: 'prompt', key: 'input.voice.ask', with: ['Choose Garden room'] });
    expect(moves[1]).toEqual({ do: 'press', candidate: one[0] });
  });

  it('"no" lets it go and presses nothing', () => {
    const { moves, state } = run([hear(1, 'garden', one), hear(2, 'no thanks', one)]);
    expect(moves[1]).toEqual({ do: 'ignore' });
    expect(state.mode).toBe('idle');
  });

  it('something else drops the question and is read as new: "back" presses Back', () => {
    const { moves } = run([hear(1, 'garden', one), hear(2, 'go back', one)]);
    expect(moves[1]).toEqual({ do: 'press', candidate: one[1] });
  });

  it('two close: asks which; "the second" means the second of the two; a bare yes asks again', () => {
    const two = [choose(1, 'Choose Garden room'), choose(2, 'Choose Garden suite'), choose(3, 'Choose Sea view room')];
    const asked = run([hear(1, 'garden', two)]);
    expect(last(asked.moves)).toEqual({ do: 'prompt', key: 'input.voice.ask.which', with: ['Choose Garden room', 'Choose Garden suite'] });
    expect(last(run([hear(2, 'yes', two)], asked.state).moves).do).toBe('prompt');
    expect(last(run([hear(2, 'garden suite', two)], asked.state).moves)).toEqual({ do: 'press', candidate: two[1] });
    const answer = last(run([hear(2, 'the first one', two)], asked.state).moves);
    expect(answer).toEqual({ do: 'press', candidate: two[0] });
  });

  it('"the second" is relative to the pair that was asked, not to the whole screen', () => {
    const screen = [choose(1, 'Choose Sea view room'), choose(2, 'Choose Garden room'), choose(3, 'Choose Garden suite')];
    const asked = run([hear(1, 'garden', screen)]);
    expect(last(asked.moves).do).toBe('prompt');
    expect(last(run([hear(2, 'second', screen)], asked.state).moves)).toEqual({ do: 'press', candidate: screen[2] });
  });

  it('when the asked control is gone, "yes" does not press a stale control', () => {
    const asked = run([hear(1, 'garden', one)]);
    const next = run([hear(2, 'yes', [button('back', 'Back')])], asked.state);
    expect(last(next.moves).do).not.toBe('press');
  });

  it('the press is the control on the CURRENT screen, not the one that was asked about', () => {
    const asked = run([hear(1, 'garden', one)]);
    const again: readonly Candidate[] = [choose(1, 'Choose Garden room'), button('back', 'Back')];
    const m = last(run([hear(2, 'yes', again)], asked.state).moves);
    expect(m).toEqual({ do: 'press', candidate: again[0] });
    expect(m.do === 'press' && m.candidate).toBe(again[0]);
  });
});

describe('confirming: the runtime dialog is open', () => {
  it('only the visible accept label, said whole, accepts', () => {
    expect(last(run([open(), hear(1, 'Yes, go ahead.')]).moves)).toEqual({ do: 'accept' });
    expect(last(run([open(), hear(1, 'yes go ahead')]).moves)).toEqual({ do: 'accept' });
    expect(last(run([open(), hear(1, 'confirm')]).moves)).toEqual({ do: 'accept' });
    expect(last(run([open(), hear(1, 'I confirm')]).moves)).toEqual({ do: 'accept' });
  });

  it.each(['yes', 'yeah', 'yep', 'sure', 'ok', 'okay', 'yes please', 'go ahead', 'book it', 'yes go ahead please', 'so yes go ahead then', 'I think yes go ahead maybe', 'yes go'])(
    '%j only repeats how to confirm',
    (said) => {
      const { moves, state } = run([open(), hear(1, said)]);
      expect(last(moves)).toEqual({ do: 'prompt', key: 'input.voice.confirm.prompt', with: ['Yes, go ahead'] });
      expect(state.mode).toBe('confirming');
    },
  );

  it.each(['no', 'nope', 'cancel', 'wait', 'stop', 'not yet', "don't", 'go back', 'no go back'])('%j declines', (said) => {
    expect(last(run([open(), hear(1, said)]).moves)).toEqual({ do: 'decline' });
  });

  it('decline beats accept in the same breath, in either order', () => {
    expect(last(run([open(), hear(1, 'yes go ahead no')]).moves)).toEqual({ do: 'decline' });
    expect(last(run([open(), hear(1, 'wait yes go ahead')]).moves)).toEqual({ do: 'decline' });
  });

  it('the screen behind the modal dialog cannot be pressed by voice', () => {
    expect(last(run([open(), hear(1, 'second one', ROOMS)]).moves).do).toBe('prompt');
    expect(last(run([open(), hear(1, 'garden room', ROOMS)]).moves).do).toBe('prompt');
  });

  it('a consent dialog works the same, with its own visible labels', () => {
    const consent = { accept: 'Allow', decline: "Don't allow" };
    expect(last(run([open(consent), hear(1, 'allow')]).moves)).toEqual({ do: 'accept' });
    expect(last(run([open(consent), hear(1, 'yes')]).moves).do).toBe('prompt');
    expect(last(run([open(consent), hear(1, 'dont allow')]).moves)).toEqual({ do: 'decline' });
  });

  it('closing the dialog by any means puts voice back on the screen', () => {
    expect(run([open(), close]).state.mode).toBe('idle');
    expect(last(run([open(), close, hear(1, 'second')]).moves).do).toBe('press');
  });

  it('a long transcript can never confirm', () => {
    expect(last(run([open(), hear(1, `yes go ahead ${'x '.repeat(400)}`)]).moves).do).toBe('prompt');
  });
});

describe('one utterance cannot select and confirm an irreversible action (PR-18)', () => {
  it('"book this room yes go ahead" on the review presses at most; it never accepts', () => {
    const { moves } = run([hear(1, 'book this room yes go ahead', REVIEW)]);
    expect(kinds(moves)).not.toContain('accept');
  });

  it('press, then the dialog opens, then the same utterance again: ignored, not accepted', () => {
    const { moves } = run([hear(1, 'book this room', REVIEW), open(), hear(1, 'book this room', REVIEW), hear(1, 'yes go ahead')]);
    expect(moves.map((m) => m.do)).toEqual(['press', 'ignore', 'ignore', 'ignore']);
  });

  it('the full climb takes three separate moments: press, dialog, explicit phrase', () => {
    const { moves } = run([hear(1, 'book this room', REVIEW), open(), hear(2, 'yes'), hear(3, 'yes go ahead')]);
    expect(moves.map((m) => m.do)).toEqual(['press', 'ignore', 'prompt', 'accept']);
  });

  it('a press of the irreversible button does not itself change the state to confirming', () => {
    expect(run([hear(1, 'book this room', REVIEW)]).state.mode).toBe('idle');
  });

  it('a dialog that opens while asking ends the question', () => {
    const { state } = run([hear(1, 'book', REVIEW), open()]);
    expect(state.mode).toBe('confirming');
  });
});

describe('replays, our own voice, and bad ids', () => {
  it('an id that does not rise is ignored, whatever it says', () => {
    const { moves } = run([hear(5, 'second'), hear(5, 'first'), hear(4, 'third'), hear(Number.NaN, 'first')]);
    expect(moves.map((m) => m.do)).toEqual(['press', 'ignore', 'ignore', 'ignore']);
  });

  it('heard over our own speech counts for nothing, even a perfect confirm', () => {
    expect(last(run([open(), hear(1, 'yes go ahead', ROOMS, true)]).moves)).toEqual({ do: 'ignore' });
    expect(last(run([hear(1, 'second', ROOMS, true)]).moves)).toEqual({ do: 'ignore' });
  });

  it('and it still uses up its id, so it cannot be heard again later', () => {
    const { moves } = run([open(), hear(1, 'yes go ahead', ROOMS, true), hear(1, 'yes go ahead')]);
    expect(moves.map((m) => m.do)).toEqual(['ignore', 'ignore', 'ignore']);
  });

  it('keeps no transcript in the state', () => {
    const one = [choose(1, 'Choose Garden room')];
    for (const [said, events] of [
      ['gardin', [hear(1, 'gardin', one)]],
      ['secretwords', [open(), hear(1, 'secretwords')]],
      ['quietquestion', [hear(1, 'is it quietquestion?')]],
      ['zzzz', [hear(1, 'zzzz')]],
    ] as const) {
      expect(JSON.stringify(run(events).state), said).not.toContain(said);
    }
  });
});
