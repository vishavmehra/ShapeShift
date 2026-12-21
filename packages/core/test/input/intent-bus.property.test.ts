/**
 * R5 style, for the input layer: no sequence of presses, in any modality, produces two irreversible
 * Taps without the first one's answer (the runtime confirm and receipt) in between (R3, D-34).
 * The checker watches only what reaches the SINK, so it does not trust the bus. Positive: the real
 * bus never violates it over random sequences. Negative: a bus with no door violates it, so the
 * checker can fail (it is not vacuous).
 */
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { createIntentBus, type IntentBus, type IntentBusDeps, type PressIntent } from '../../src/input/intent-bus';
import type { Tap } from '../../src/shell/surface';
import type { InputModality } from '../../src/types';
import { flush } from './bus-fixtures';

/** The test's own idea of what is irreversible: the review's Book action. Writes (hold_room) are listed too. */
const IRREVERSIBLE = new Set(['book_room']);
const WRITES = new Set(['hold_room']);
const nameOf = (t: Tap): string => t.action.replace('$flow.', '');

type Op =
  | { readonly op: 'emit'; readonly kind: PressIntent['kind']; readonly n: number; readonly via: InputModality }
  | { readonly op: 'tap'; readonly name: string; readonly stale: boolean }
  | { readonly op: 'settle'; readonly at: number }
  | { readonly op: 'fail'; readonly at: number }
  | { readonly op: 'screen'; readonly review: boolean };

const via = fc.constantFrom<InputModality>('touch', 'keyboard', 'voice', 'head', 'switch');
const ops: fc.Arbitrary<Op[]> = fc.array(
  fc.oneof(
    fc.record({ op: fc.constant('emit' as const), kind: fc.constantFrom<PressIntent['kind']>('activate', 'back', 'more', 'choose'), n: fc.integer({ min: -1, max: 5 }), via }),
    fc.record({ op: fc.constant('tap' as const), name: fc.constantFrom('continue', 'back', 'next', 'choose', 'hold_room', 'book_room'), stale: fc.boolean() }),
    fc.record({ op: fc.constant('settle' as const), at: fc.nat(10) }),
    fc.record({ op: fc.constant('fail' as const), at: fc.nat(10) }),
    fc.record({ op: fc.constant('screen' as const), review: fc.boolean() }),
  ),
  { maxLength: 40 },
);

interface Pending {
  readonly irreversible: boolean;
  resolve(v: boolean): void;
  reject(e: Error): void;
}

/** Runs the ops against a bus and returns the first rule the SINK saw broken, or null. */
async function violation(make: (d: IntentBusDeps) => IntentBus, sequence: readonly Op[]): Promise<string | null> {
  const open = new Set<Pending>();
  let broken: string | null = null;
  let current = true; // is the screen the press came from still the current one
  let review = false; // does `activate` mean Book right now
  const sink: IntentBusDeps['sink'] = (tap) =>
    new Promise<boolean>((resolve, reject) => {
      const mine: Pending = { irreversible: IRREVERSIBLE.has(nameOf(tap)), resolve, reject };
      if (!current) broken ??= 'a Tap from a stale screen reached the sink';
      if (mine.irreversible && [...open].some((p) => p.irreversible)) broken ??= 'two irreversible Taps without an answer between';
      if (open.size > 0) broken ??= 'a Tap reached the sink while another was unanswered';
      open.add(mine);
    });
  // The caller of a tap always owns its answer; here nobody reads it, so a failed one is dropped on purpose.
  const submit = (name: string): void => {
    const r = bus.submit({ action: `$flow.${name}` }, () => current);
    if (r.ok) void r.done.catch(() => undefined);
  };
  const press = (name: string): (() => void) => () => submit(name);
  const bus: IntentBus = make({
    sink,
    targets: {
      activate: () => press(review ? 'book_room' : 'continue'),
      back: () => press('back'),
      more: () => press('next'),
      choice: (n) => (n >= 1 && n <= 3 ? press('choose') : undefined),
    },
  });
  const answer = (at: number, how: (p: Pending) => void): void => {
    const list = [...open];
    const p = list[at % Math.max(list.length, 1)];
    if (p === undefined) return;
    open.delete(p);
    how(p);
  };
  for (const o of sequence) {
    current = true;
    switch (o.op) {
      case 'emit':
        bus.emit(o.kind === 'choose' ? { kind: 'choose', n: o.n } : { kind: o.kind }, o.via);
        break;
      case 'tap':
        current = !o.stale;
        submit(o.name);
        break;
      case 'settle':
        answer(o.at, (p) => p.resolve(true));
        break;
      case 'fail':
        answer(o.at, (p) => p.reject(new Error('failed')));
        break;
      case 'screen':
        review = o.review;
        break;
    }
    await flush();
  }
  // Liveness: once everything is answered the door is open again, so the screen is never stuck.
  for (const p of [...open]) p.resolve(true);
  open.clear();
  await flush();
  current = true;
  const last = bus.submit({ action: '$flow.continue' }, () => current);
  if (broken === null && !last.ok) broken = 'the door stayed shut after every Tap was answered';
  if (last.ok) void last.done.catch(() => undefined);
  return broken;
}

/** A bus with no door: every Tap goes straight to the sink. */
const naive = (d: IntentBusDeps): IntentBus => ({
  emit: () => ({ ok: true, tap: false }),
  note: () => undefined,
  submit: (tap) => ({ ok: true, done: d.sink(tap) }),
});

const run = (o: Op[]): Promise<string | null> => violation(createIntentBus, o);

describe('R3 at the input layer: no second irreversible Tap before the first is answered', () => {
  it('holds for any sequence of presses, answers, failures, stale screens and screen changes', async () => {
    await fc.assert(fc.asyncProperty(ops, async (sequence) => (await run(sequence)) === null), { numRuns: 300 });
  });

  it('holds on the two sequences that matter most (double Book, and Book then Book again after a failure)', async () => {
    const book: Op = { op: 'tap', name: 'book_room', stale: false };
    expect(await run([book, book])).toBeNull();
    expect(await run([book, { op: 'fail', at: 0 }, book, book])).toBeNull();
    expect(await run([{ op: 'screen', review: true }, { op: 'emit', kind: 'activate', n: 0, via: 'voice' }, { op: 'emit', kind: 'activate', n: 0, via: 'head' }])).toBeNull();
  });

  it('a write is held to the same rule', async () => {
    expect(WRITES.has('hold_room')).toBe(true);
    const hold: Op = { op: 'tap', name: 'hold_room', stale: false };
    expect(await run([hold, hold, { op: 'settle', at: 0 }, hold])).toBeNull();
  });

  it('NEGATIVE: the checker catches a bus with no door (double Book)', async () => {
    const book: Op = { op: 'tap', name: 'book_room', stale: false };
    expect(await violation(naive, [book, book])).toBe('two irreversible Taps without an answer between');
  });

  it('NEGATIVE: the checker catches a bus with no door on random sequences', async () => {
    const result = await fc.check(fc.asyncProperty(ops, async (sequence) => (await violation(naive, sequence)) === null), { numRuns: 300 });
    expect(result.failed).toBe(true);
  });

  it('NEGATIVE: the checker catches a bus that ignores a stale screen', async () => {
    const noStale = (d: IntentBusDeps): IntentBus => {
      const real = createIntentBus(d);
      return { ...real, submit: (tap) => real.submit(tap) }; // drops `fresh`
    };
    expect(await violation(noStale, [{ op: 'tap', name: 'continue', stale: true }])).toBe('a Tap from a stale screen reached the sink');
  });
});
