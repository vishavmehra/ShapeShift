// The voice side hands the shell moves; the shell passes them to the intent bus. This proves the two
// fit: a press is `bus.emit(candidate.intent, 'voice')` and the Tap says it came by voice; a command
// and a question are intents the bus routes to `other`, never to the sink.
import { describe, expect, it } from 'vitest';
import type { OtherIntent } from '../../../src/input/intent-bus';
import { START, ladderStep } from '../../../src/input/voice/ladder';
import { makeBus } from '../bus-fixtures';
import { LEX, ROOMS } from './fixtures';

const say = (text: string) => ladderStep({ lexicon: LEX }, START, { type: 'heard', utterance: { id: 1, text }, screen: ROOMS }).move;

describe('voice moves through the intent bus', () => {
  it('"the second one" is a Tap for option 2, labelled voice', () => {
    const { bus, seen } = makeBus();
    const move = say('the second one');
    expect(move.do).toBe('press');
    if (move.do === 'press') expect(bus.emit(move.candidate.intent, 'voice')).toEqual({ ok: true, tap: true });
    expect(seen).toEqual([{ action: '$flow.choose', values: { room: 'r2' }, via: 'voice' }]);
  });

  it('a command and a question reach `other` and never the sink', () => {
    const got: OtherIntent[] = [];
    const { bus, seen } = makeBus({ other: (i) => void got.push(i) });
    const help = say('help');
    if (help.do === 'command') bus.emit(help.intent, 'voice');
    const q = say('is it quiet?');
    if (q.do === 'say') bus.emit({ kind: 'say', text: q.text }, 'voice');
    expect(got).toEqual([{ kind: 'help' }, { kind: 'say', text: 'is it quiet?' }]);
    expect(seen).toEqual([]);
  });

  it('a voice press while an earlier Tap is unanswered is refused as busy, like any other', () => {
    const { bus } = makeBus();
    bus.submit({ action: '$flow.book_room' });
    expect(bus.emit({ kind: 'choose', n: 1 }, 'voice')).toEqual({ ok: false, reason: 'busy' });
  });
});
