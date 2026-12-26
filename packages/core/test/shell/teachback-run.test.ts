// One-step teach-back in the shell (teachback-run.ts, flow.md S-12c): the question comes after the visitor presses Book
// and before the runtime's dialog, which still follows and still decides (R3). No model on any of it (R2).
import { describe, expect, it } from 'vitest';
import { TEACHBACK_MAX_TRIES } from '../../src/config/thresholds';
import { TEACHBACK_FIELD, type TeachBackSpec } from '../../src/flow/teachback';
import type { BindingPath, CopyKey, StepId } from '../../src/types';
import { GUEST, STAY, makeSite, specFile, toReview, type TestSite } from './fake-site';
import type { Mode } from '../../src/shell/modes';

const TEACH: TeachBackSpec = {
  step: 'review' as StepId,
  ask: 'teachback.nights' as CopyKey,
  again: 'teachback.nights.again' as CopyKey,
  againOne: 'teachback.nights.again.one' as CopyKey,
  explain: 'teachback.nights.explain' as CopyKey,
  explainOne: 'teachback.nights.explain.one' as CopyKey,
  fact: '$data.quote_stay.nights' as BindingPath,
  min: 1,
  max: 30,
};

async function atReview(mode: Mode = 'one-step', teachBack: TeachBackSpec = TEACH): Promise<TestSite> {
  const t = await makeSite({ mode, options: { teachBack } });
  await toReview(t);
  return t;
}
const booked = (t: TestSite): number => t.engine.actions.ran.filter((r) => r.name === 'book_room').length;
const answer = (t: TestSite, n: number): Promise<boolean> => t.tap('$flow.continue', { [TEACHBACK_FIELD]: n });
const stepOf = (t: TestSite): string => t.surface.last.plan.step;

describe('teach-back before the booking dialog', () => {
  it('asks the question when Book is pressed, and asks the runtime nothing yet', async () => {
    const t = await atReview();
    const dialogs = t.host.requests.length; // the hold's
    await t.tap('$flow.book_room');
    expect(stepOf(t)).toBe('teachback');
    expect(t.surface.last.io.chrome?.progress).toBeUndefined(); // not a counted step
    expect(t.surface.last.io.chrome?.help).toBe(true);
    expect(t.host.requests).toHaveLength(dialogs);
    expect(booked(t)).toBe(0);
    expect(t.at()).toBe('review'); // the flow has not moved: the question is not a step
    expect(t.failures).toEqual([]);
  });

  it('a right answer goes on to the runtime dialog, and the booking follows its Yes', async () => {
    const t = await atReview();
    const dialogs = t.host.requests.length;
    await t.tap('$flow.book_room');
    await answer(t, STAY.nights);
    expect(t.host.requests).toHaveLength(dialogs + 1);
    expect(booked(t)).toBe(1);
    expect(t.at()).toBe('result');
    expect(t.engine.streamCalls).toEqual([]);
  });

  it('a wrong answer shows the fact again and asks again; nothing is booked', async () => {
    const t = await atReview();
    await t.tap('$flow.book_room');
    await answer(t, STAY.nights + 1);
    expect(stepOf(t)).toBe('teachback');
    expect(t.surface.last.plan.nodes.some((n) => n.c === 'ss-text-block')).toBe(true); // the fact, from copy
    expect(booked(t)).toBe(0);
    await answer(t, STAY.nights);
    expect(booked(t)).toBe(1);
  });

  it('after the last wrong answer the fact is explained, and Continue goes on to the dialog: it never blocks', async () => {
    const t = await atReview();
    await t.tap('$flow.book_room');
    for (let i = 0; i < TEACHBACK_MAX_TRIES; i += 1) await answer(t, 29);
    expect(t.surface.last.plan.nodes.some((n) => n.c === 'ss-stepper')).toBe(false); // the explanation has no question
    expect(booked(t)).toBe(0);
    await t.tap('$flow.continue');
    expect(t.host.requests).toHaveLength(2); // the hold's and the booking's
    expect(booked(t)).toBe(1);
  });

  it('declining the dialog returns to the review, and Book asks the question again', async () => {
    const t = await atReview();
    await t.tap('$flow.book_room');
    t.host.answer = 'decline';
    await answer(t, STAY.nights);
    expect(booked(t)).toBe(0);
    expect(t.at()).toBe('review');
    expect(stepOf(t)).toBe('review');
    t.host.answer = 'accept';
    await t.tap('$flow.book_room');
    expect(stepOf(t)).toBe('teachback');
  });

  it('Back from the question is the review again, with nothing booked', async () => {
    const t = await atReview();
    await t.tap('$flow.book_room');
    await t.tap('$flow.back');
    expect(stepOf(t)).toBe('review');
    expect(t.at()).toBe('review');
    expect(booked(t)).toBe(0);
  });

  it('the answer is not a flow field: it is in no event and not in the answers', async () => {
    const t = await atReview();
    await t.tap('$flow.book_room');
    await answer(t, STAY.nights);
    expect(JSON.stringify(t.site.store.events())).not.toContain(TEACHBACK_FIELD);
    expect(Object.keys(t.site.store.state().answers)).not.toContain(TEACHBACK_FIELD);
    expect(booked(t)).toBe(1);
  });

  it('keeps the guest out of the question screens (R6)', async () => {
    const t = await atReview();
    await t.tap('$flow.book_room');
    await answer(t, STAY.nights + 1);
    const shown = JSON.stringify(t.surface.shown.filter((s) => s.plan.step === 'teachback').map((s) => ({ plan: s.plan, answers: s.io.answers })));
    for (const value of Object.values(GUEST)) expect(shown).not.toContain(value);
  });

  it('lean asks no question: its preset says off, so the dialog comes straight away', async () => {
    const t = await atReview('lean');
    await t.tap('$flow.book_room');
    expect(t.surface.shown.some((s) => s.plan.step === 'teachback')).toBe(false);
    expect(t.host.requests).toHaveLength(2);
    expect(booked(t)).toBe(1);
  });

  it("the hotel's own spec asks in one-step: Book shows the question, not the dialog (the entry is the spec's, not the host's)", async () => {
    const t = await makeSite({ mode: 'one-step', options: { spec: specFile as never } });
    await toReview(t);
    const dialogs = t.host.requests.length;
    await t.tap('$flow.book_room');
    expect(stepOf(t)).toBe('teachback');
    expect(t.host.requests).toHaveLength(dialogs);
    expect(booked(t)).toBe(0);
    expect(t.failures).toEqual([]);
  });

  it('a site with no teachBack asks nothing, in one-step too', async () => {
    const t = await makeSite({ mode: 'one-step' });
    await toReview(t);
    await t.tap('$flow.book_room');
    expect(t.surface.shown.some((s) => s.plan.step === 'teachback')).toBe(false);
    expect(booked(t)).toBe(1);
  });

  it('a question screen that fails the checks is no screen: the shell fails open and nothing is booked (I4)', async () => {
    const t = await atReview('one-step', { ...TEACH, ask: 'teachback.not.a.key' as CopyKey });
    await t.tap('$flow.book_room');
    expect(t.failures).toHaveLength(1);
    expect(t.surface.originals).toBe(1);
    expect(booked(t)).toBe(0);
  });
});
