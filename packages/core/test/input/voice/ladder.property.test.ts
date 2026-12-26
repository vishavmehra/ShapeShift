/**
 * PR-18 (reserved for the voice matcher; R5 style, positive and negative). Random scripts of
 * utterances, dialogs opening and closing, screens changing, replays and speech echo are run through
 * the ladder, and an independent checker watches every move:
 *   A. no move ever names a control that is not on the screen of that moment;
 *   B. no single utterance both selects and confirms: a dialog is answered only after the port said
 *      it is open, only by the whole explicit phrase, and never by an id that was already used;
 *   C. a bare yes never confirms, decline beats accept, and our own voice counts for nothing;
 *   D. (so the checker is not vacuous) when all of that allows it, the explicit phrase DOES accept.
 * Negative: four ladders with one rule removed each are caught.
 */
import fc from 'fast-check';
import { describe, expect, it, vi } from 'vitest';
import { START, ladderStep, type DialogView, type LadderEnv, type LadderEvent, type LadderState, type LadderStep, type Utterance } from '../../../src/input/voice/ladder';
import { tokens, sameTokens } from '../../../src/input/voice/text';
import type { Candidate } from '../../../src/input/voice/types';
import { DETAILS, DIALOG, LEX, REVIEW, ROOMS, button, choose } from './fixtures';

// Thousands of random cases: a slow or busy machine needs more than the default 5 s, and that is not a failure of the rule.
vi.setConfig({ testTimeout: 60_000 });

const env: LadderEnv = { lexicon: LEX };
type StepFn = (env: LadderEnv, state: LadderState, event: LadderEvent) => LadderStep;
const CONSENT: DialogView = { accept: 'Allow', decline: "Don't allow" };

type Part = { readonly w: string } | { readonly label: number };
type Op =
  | { readonly op: 'say'; readonly parts: readonly Part[]; readonly echo: boolean }
  | { readonly op: 'dialog'; readonly open: 0 | 1 | 2 }
  | { readonly op: 'screen'; readonly screen: readonly Candidate[] }
  | { readonly op: 'replay' };

const WORDS = ['garden', 'sea', 'view', 'room', 'book', 'this', 'back', 'go', 'ahead', 'yes', 'no', 'yeah', 'ok', 'confirm', 'allow', 'wait', 'stop',
  'first', 'second', 'last', 'one', '2', 'the', 'please', 'help', 'is', 'what', 'repeat', 'banana', 'continue'];
const MIXED: readonly Candidate[] = [choose(1, 'Choose Garden room'), choose(2, 'Choose Garden suite'), button('more', 'Show more'), ...REVIEW];
const randomCandidate = fc.record({ label: fc.array(fc.constantFrom(...WORDS), { minLength: 1, maxLength: 3 }).map((w) => w.join(' ')), n: fc.integer({ min: 1, max: 4 }),
  kind: fc.constantFrom('choose', 'back', 'more', 'activate'), commit: fc.constantFrom(undefined, 'write', 'irreversible') }).map((r): Candidate => ({
  label: r.label,
  intent: r.kind === 'choose' ? { kind: 'choose', n: r.n } : { kind: r.kind },
  ...(r.commit === undefined ? {} : { commit: r.commit }),
}));
const phrases = ['yes go ahead', 'yes', 'confirm', 'I confirm', 'no', 'wait yes go ahead', 'yes go ahead no', 'Yes, go ahead.', 'allow', 'Allow', 'dont allow', 'ok'].map((w) => ({ w }));
const part = fc.oneof(fc.constantFrom(...WORDS).map((w) => ({ w })), fc.constantFrom(...phrases), fc.nat(5).map((label) => ({ label })));
const op: fc.Arbitrary<Op> = fc.oneof(
  { weight: 6, arbitrary: fc.record({ op: fc.constant('say' as const), parts: fc.array(part, { maxLength: 6 }), echo: fc.constant(false) }) },
  { weight: 1, arbitrary: fc.record({ op: fc.constant('say' as const), parts: fc.array(part, { maxLength: 4 }), echo: fc.constant(true) }) },
  // Whole utterances that are exactly the sort of thing a visitor says to a dialog, so the accept path is walked often.
  { weight: 4, arbitrary: fc.record({ op: fc.constant('say' as const), parts: fc.constantFrom(...phrases).map((p) => [p]), echo: fc.constant(false) }) },
  { weight: 3, arbitrary: fc.record({ op: fc.constant('dialog' as const), open: fc.constantFrom(0 as const, 1 as const, 2 as const) }) },
  { weight: 2, arbitrary: fc.record({ op: fc.constant('screen' as const), screen: fc.oneof(fc.constantFrom(ROOMS, REVIEW, DETAILS, MIXED, []), fc.array(randomCandidate, { maxLength: 5 })) }) },
  { weight: 1, arbitrary: fc.record({ op: fc.constant('replay' as const) }) },
);
const scripts = fc.array(op, { maxLength: 30 });

const textOf = (parts: readonly Part[], screen: readonly Candidate[]): string =>
  parts.map((p) => ('w' in p ? p.w : (screen[p.label % Math.max(screen.length, 1)]?.label ?? 'x'))).join(' ');

/** Would this utterance, said whole to an open dialog, be an explicit accept? Written apart from the ladder. */
function explicit(text: string, d: DialogView): boolean {
  const t = tokens(text);
  if (t.length === 0 || t.some((w) => LEX.stop.has(w))) return false;
  const run = tokens(d.decline);
  for (let i = 0; i + run.length <= t.length && run.length > 0; i++) if (sameTokens(t.slice(i, i + run.length), run)) return false;
  return sameTokens(t, tokens(d.accept)) || LEX.confirm.some((p) => sameTokens(p, t));
}

/** Runs a script; returns the first broken rule, or null. */
function violation(step: StepFn, script: readonly Op[]): string | null {
  let state = START;
  let screen: readonly Candidate[] = ROOMS;
  let dialog: DialogView | null = null; // what the port last said, kept by the checker alone
  let confirming = false; // the checker's own belief: a dialog is open and nothing has answered it yet
  let id = 0;
  let last: { id: number; text: string } | null = null;
  const used = new Set<number>(); // ids that already produced an action
  for (const o of script) {
    if (o.op === 'screen') { screen = o.screen; continue; }
    if (o.op === 'dialog') {
      dialog = o.open === 0 ? null : o.open === 1 ? DIALOG : CONSENT;
      confirming = dialog !== null;
      state = step(env, state, { type: 'dialog', dialog }).state;
      continue;
    }
    const replay = o.op === 'replay';
    if (replay && last === null) continue;
    const utterance: Utterance = replay ? { id: (last as { id: number }).id, text: (last as { text: string }).text } : { id: (id += 1), text: textOf(o.parts, screen), ...(o.echo ? { overSpeech: true } : {}) };
    if (!replay) last = { id: utterance.id, text: utterance.text };
    const r = step(env, state, { type: 'heard', utterance, screen });
    const m = r.move;
    state = r.state;
    const text = utterance.text;
    const fresh = !replay && !(o as { echo?: boolean }).echo;
    if (!fresh && m.do !== 'ignore') return `a ${replay ? 'replayed' : 'spoken-over'} utterance caused ${m.do}`;
    if (m.do === 'press' && !screen.includes(m.candidate)) return 'press of a control that is not on the screen';
    if (m.do === 'prompt' && m.key !== 'input.voice.confirm.prompt' && m.with.some((l) => !screen.some((c) => c.label === l))) return 'prompt names a control that is not on the screen';
    if (m.do === 'command' && !['help', 'repeat', 'pause'].includes(m.intent.kind)) return `command outside the closed set: ${m.intent.kind}`;
    if (m.do === 'say' && m.text !== text.trim()) return 'say carries words that are not the visitor\u2019s own';
    if (m.do === 'accept' || m.do === 'decline') {
      if (dialog === null || !confirming) return `${m.do} while no dialog was open`;
      if (m.do === 'accept' && !explicit(text, dialog)) return `accept on words that are not the explicit phrase: "${text}"`;
      if (m.do === 'accept' && LEX.yes.some((p) => sameTokens(p, tokens(text)))) return 'a bare yes accepted';
    }
    if (confirming && dialog !== null && fresh && explicit(text, dialog) && m.do !== 'accept') return 'the explicit phrase did not accept (the checker would be vacuous)';
    if (m.do === 'accept' || m.do === 'decline') confirming = false;
    if (['press', 'accept', 'decline', 'say', 'command'].includes(m.do)) {
      if (used.has(utterance.id)) return 'one utterance acted twice';
      used.add(utterance.id);
    }
  }
  return null;
}

describe('PR-18: no transcript reaches what is not on screen, and none selects and confirms an irreversible action', () => {
  it('holds over random scripts', () => {
    fc.assert(fc.property(scripts, (s) => violation(ladderStep, s) === null), { numRuns: 600 });
  });

  it('holds on the scripts that matter most', () => {
    const say = (...w: string[]): Op => ({ op: 'say', parts: w.map((x) => ({ w: x })), echo: false });
    const review: Op = { op: 'screen', screen: REVIEW };
    expect(violation(ladderStep, [review, say('book', 'this', 'room', 'yes', 'go', 'ahead')])).toBeNull();
    expect(violation(ladderStep, [review, say('book', 'this', 'room'), { op: 'dialog', open: 1 }, say('yes'), say('yes', 'go', 'ahead')])).toBeNull();
    expect(violation(ladderStep, [review, say('book', 'this', 'room'), { op: 'dialog', open: 1 }, { op: 'replay' }, say('wait', 'yes', 'go', 'ahead')])).toBeNull();
    expect(violation(ladderStep, [{ op: 'dialog', open: 1 }, { op: 'say', parts: [{ w: 'yes go ahead' }], echo: true }, { op: 'replay' }])).toBeNull();
  });

  // Each of these removes one rule from the real ladder. The checker must see it.
  const heardText = (e: LadderEvent): string => (e.type === 'heard' ? e.utterance.text : '');
  const naive: Record<string, StepFn> = {
    'accepts any sentence with a yes in it': (en, s, e) => (s.mode === 'confirming' && tokens(heardText(e)).includes('yes') ? { state: { mode: 'idle', lastId: s.lastId }, move: { do: 'accept' } } : ladderStep(en, s, e)),
    'selects and confirms in one utterance': (en, s, e) => {
      const r = ladderStep(en, s, e);
      return r.move.do === 'press' && r.move.candidate.commit !== undefined && /yes go ahead/.test(heardText(e).toLowerCase()) ? { state: r.state, move: { do: 'accept' } } : r;
    },
    'lets a replayed transcript through': (en, s, e) => (e.type === 'heard' ? ladderStep(en, s, { ...e, utterance: { ...e.utterance, id: s.lastId + 1 } }) : ladderStep(en, s, e)),
    'trusts speech heard over our own voice': (en, s, e) => (e.type === 'heard' ? ladderStep(en, s, { ...e, utterance: { id: e.utterance.id, text: e.utterance.text } }) : ladderStep(en, s, e)),
  };

  // The random search alone is not a guarantee (the one-utterance script is a rare combination, so it missed it in some runs):
  // each broken ladder is also tried first on the one script that exposes it, so the control cannot pass by luck.
  const exposing: Record<string, Op[]> = {
    'selects and confirms in one utterance': [{ op: 'screen', screen: REVIEW }, { op: 'say', parts: ['book', 'this', 'room', 'yes', 'go', 'ahead'].map((w) => ({ w })), echo: false }],
  };
  it.each(Object.keys(naive))('NEGATIVE: the checker catches a ladder that %s (random)', (name) => {
    const examples = exposing[name] === undefined ? [] : [[exposing[name] as Op[]] as [Op[]]];
    const result = fc.check(fc.property(scripts, (s) => violation(naive[name] as StepFn, s) === null), { numRuns: 1500, examples });
    expect(result.failed, name).toBe(true);
  });

  it('NEGATIVE: the checker catches a ladder that never accepts (it would be safe and useless)', () => {
    const never: StepFn = (en, s, e) => {
      const r = ladderStep(en, s, e);
      return r.move.do === 'accept' ? { state: r.state, move: { do: 'prompt', key: 'input.voice.confirm.prompt', with: [] } } : r;
    };
    expect(violation(never, [{ op: 'dialog', open: 1 }, { op: 'say', parts: [{ w: 'yes go ahead' }], echo: false }])).toMatch(/vacuous/);
  });

  it('NEGATIVE, direct: the double-duty utterance is caught by name', () => {
    const script: Op[] = [{ op: 'screen', screen: REVIEW }, { op: 'say', parts: [{ w: 'book this room yes go ahead' }], echo: false }];
    expect(violation(naive['selects and confirms in one utterance'] as StepFn, script)).toBe('accept while no dialog was open');
  });
});
