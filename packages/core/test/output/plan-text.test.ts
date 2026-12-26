// What a screen says: the h1, then key facts from the plan, only through the shell's own copy resolution.
import { describe, expect, it } from 'vitest';
import { PART_KEY, planUtterances, type SpokenOptions, type SpokenSource } from '../../src/output/plan-text';
import { PLAN_VERSION, type BindingPath, type CopyKey, type PlanParams, type ScreenNode, type ScreenPlan, type StepId } from '../../src/types';

const key = (k: string): CopyKey => k as CopyKey;
const plan = (nodes: readonly ScreenNode[]): ScreenPlan => ({
  v: PLAN_VERSION,
  catalog: '0',
  step: 'review' as StepId,
  class: 'C3',
  nodes,
  moreDetails: [],
  source: 'shipped',
});

/** A source backed by a table, that records every ask (to prove what is never asked for). */
function source(table: Readonly<Record<string, readonly string[]>>) {
  const asked: { ref: string; options: SpokenOptions | undefined }[] = [];
  const s: SpokenSource = {
    lines(ref, options) {
      asked.push({ ref, options });
      return table[ref] ?? [];
    },
  };
  return { s, asked };
}

const REVIEW: ScreenNode = {
  c: 'ss-review',
  params: { N1: '$data.stay.nights' as BindingPath } as PlanParams,
  groups: [
    {
      id: 'stay',
      label: key('review.stay'),
      lines: [
        { term: key('review.room'), value: key('review.room.value') },
        { term: key('review.nights'), value: '$data.stay.nights' as BindingPath },
        { term: key('review.deposit'), value: '$data.quote.deposit' as BindingPath, kind: 'price' },
        { term: key('review.total'), value: '$data.quote.total' as BindingPath, kind: 'total' },
      ],
    },
    { id: 'guest', label: key('review.guest'), lines: [{ term: key('review.name'), value: '$vault.name' as BindingPath }] },
  ],
};

const TABLE = {
  'step.title': ['Check your booking'],
  'step.intro': ['Please check each line.', 'Then confirm.'],
  'choose.legend': ['Which room?'],
  'review.stay': ['Your stay'],
  'review.room': ['Room'],
  'review.room.value': ['Sea view'],
  'review.nights': ['Nights'],
  '$data.stay.nights': ['3'],
  'review.deposit': ['Deposit'],
  '$data.quote.deposit': ['₹1,500'],
  'review.total': ['Total'],
  '$data.quote.total': ['₹4,500'],
  'review.guest': ['Guest'],
  'review.name': ['Name'],
} as const;

describe('planUtterances', () => {
  const nodes: ScreenNode[] = [
    { c: 'ss-heading', level: 2, text: key('step.sub') },
    { c: 'ss-heading', level: 1, text: key('step.title') },
    { c: 'ss-text-block', text: key('step.intro') },
    { c: 'ss-choice-list', legend: key('choose.legend') },
    REVIEW,
    { c: 'ss-button', label: key('action.confirm') },
  ];

  it('says the h1 first, then the key facts in screen order, and no buttons or smaller headings', () => {
    const { s } = source({ ...TABLE, 'step.sub': ['Part two'], 'action.confirm': ['Confirm'] });
    expect(planUtterances(plan(nodes), s)).toEqual([
      'Check your booking',
      'Please check each line.',
      'Then confirm.',
      'Which room?',
      'Your stay',
      'Room',
      'Sea view',
      'Nights',
      '3',
      'Deposit',
      '₹1,500',
      'Total',
      '₹4,500',
      'Guest',
    ]);
  });

  it('never asks for a vault value, and drops that line whole (its term would be a question with no answer)', () => {
    const { s, asked } = source(TABLE);
    const out = planUtterances(plan(nodes), s);
    expect(asked.some((a) => a.ref.startsWith('$vault.'))).toBe(false);
    expect(out).not.toContain('Name');
  });

  it('passes the node params, and asks for money formatting only on price and total lines', () => {
    const { s, asked } = source(TABLE);
    planUtterances(plan(nodes), s);
    const ask = (ref: string): SpokenOptions | undefined => asked.find((a) => a.ref === ref)?.options;
    expect(ask('review.room.value')).toEqual({ params: REVIEW.params, price: false });
    expect(ask('$data.quote.deposit')).toEqual({ params: REVIEW.params, price: true });
    expect(ask('$data.quote.total')?.price).toBe(true);
    expect(ask('$data.stay.nights')?.price).toBe(false);
    expect(ask('choose.legend')).toBeUndefined();
  });

  it('skips what does not resolve and blank lines, and says nothing for a screen with no h1 or facts', () => {
    const { s } = source({ 'step.title': ['  '], 'step.intro': ['', 'Real'] });
    expect(planUtterances(plan(nodes), s)).toEqual(['Real']);
    expect(planUtterances(plan([{ c: 'ss-button', label: key('x') }]), source(TABLE).s)).toEqual([]);
  });

  it('a list value is one utterance per item, as the screen shows it', () => {
    const { s } = source({ 'step.intro': ['Wi-Fi', 'Breakfast', 'Parking'] });
    expect(planUtterances(plan([{ c: 'ss-text-block', text: key('step.intro') }]), s)).toEqual(['Wi-Fi', 'Breakfast', 'Parking']);
  });

  it('reads only what the source returns: it adds no words of its own', () => {
    const { s } = source(TABLE);
    const everything = planUtterances(plan(nodes), s);
    const allowed = new Set<string>(Object.values(TABLE).flat());
    expect(everything.every((line) => allowed.has(line))).toBe(true);
  });
});

describe('"Part n of m" for a step the solver split into pages', () => {
  const paged = (index: number, count: number): ScreenPlan => ({
    ...plan([
      { c: 'ss-heading', level: 1, text: key('step.title') },
      { c: 'ss-text-block', text: key('step.intro') },
    ]),
    page: { index, count },
  });

  it('says the part line right after the h1, with the 1-based page and the count, through the same copy key the renderer draws', () => {
    const { s, asked } = source({ ...TABLE, 'screen.part': ['Part 2 of 3'] });
    expect(planUtterances(paged(1, 3), s)).toEqual(['Check your booking', 'Part 2 of 3', 'Please check each line.', 'Then confirm.']);
    const part = asked.find((a) => a.ref === PART_KEY);
    expect(part?.options).toEqual({ extra: { page: 2, count: 3 } });
  });

  it('says nothing about parts for a one-screen step', () => {
    const { s, asked } = source({ ...TABLE, 'screen.part': ['Part 1 of 1'] });
    expect(planUtterances(plan([{ c: 'ss-heading', level: 1, text: key('step.title') }]), s)).toEqual(['Check your booking']);
    expect(asked.some((a) => a.ref === PART_KEY)).toBe(false);
  });

  it('skips the line when the copy does not resolve, and keeps the rest', () => {
    const { s } = source(TABLE);
    expect(planUtterances(paged(0, 2), s)).toEqual(['Check your booking', 'Please check each line.', 'Then confirm.']);
  });
});

describe('the original text after a fidelity failure (TD-45)', () => {
  it('speaks exactly what the screen shows: the source hands back the original, and that is what is read', () => {
    const original = 'Cancel for free until 1 January.';
    const { s } = source({ 'step.intro': [original] });
    expect(planUtterances(plan([{ c: 'ss-text-block', text: key('step.intro') }]), s)).toEqual([original]);
  });
});
