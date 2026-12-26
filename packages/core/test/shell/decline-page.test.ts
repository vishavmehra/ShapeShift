// One-step review that has several parts: declining the runtime's dialog keeps the part the visitor was on (the Book button
// is on the last one), returns focus to that button, and loses no answer. Before the fix the review came back at "Part 1 of n"
// and Book was off screen (gate S-12b, found by B4). A real entry to the review still starts at the first part.
import { describe, expect, it } from 'vitest';
import type { TeachBackSpec } from '../../src/flow/teachback';
import { TEACHBACK_FIELD } from '../../src/flow/teachback';
import type { BindingPath, CopyKey, StepId } from '../../src/types';
import { GUEST, STAY, makeSite, toGuest, type TestSite } from './fake-site';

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
/** Short enough that the one-step review does not fit on one screen; the earlier steps are drawn at a normal height. */
const SMALL_VIEWPORT_PX = 200;

const shown = (t: TestSite) => t.surface.last.plan;
const partOf = (t: TestSite): { index: number; count: number } => shown(t).page ?? { index: 0, count: 1 };

/** The visitor is on the LAST part of a review that has several. */
async function onLastPart(): Promise<{ t: TestSite; count: number }> {
  let viewport = 800;
  const t = await makeSite({ mode: 'one-step', options: { teachBack: TEACH, viewportHeightPx: () => viewport } });
  await toGuest(t);
  viewport = SMALL_VIEWPORT_PX;
  await t.tap('$flow.continue', { ...GUEST });
  const { count } = partOf(t);
  expect(shown(t).step, 'the review is on screen').toBe('review');
  expect(count, 'the review has several parts at this height').toBeGreaterThan(1);
  for (let i = 0; i < count - 1; i += 1) await t.tap('$flow.next');
  expect(partOf(t).index).toBe(count - 1);
  return { t, count };
}

describe('declining the booking dialog in one-step', () => {
  it('draws the same part again, with focus asked for the Book button, and keeps every answer', async () => {
    const { t, count } = await onLastPart();
    const answers = JSON.stringify(t.site.store.state().answers);
    await t.tap('$flow.book_room'); // the question first
    t.host.answer = 'decline';
    await t.tap('$flow.continue', { [TEACHBACK_FIELD]: STAY.nights });
    expect(t.at()).toBe('review');
    expect(shown(t).step).toBe('review');
    expect(partOf(t)).toEqual({ index: count - 1, count });
    expect(t.surface.last.io.redraw?.focusAction).toBe('book_room');
    expect(JSON.stringify(t.site.store.state().answers)).toBe(answers);
    expect(t.engine.actions.ran.filter((r) => r.name === 'book_room')).toHaveLength(0);
    expect(t.failures).toEqual([]);
  });

  it('Book is still on screen and a second press asks the question again', async () => {
    const { t } = await onLastPart();
    await t.tap('$flow.book_room');
    t.host.answer = 'decline';
    await t.tap('$flow.continue', { [TEACHBACK_FIELD]: STAY.nights });
    const buttons = shown(t).nodes.flatMap((n) => (n.c === 'ss-button' && n.bind?.action !== undefined ? [n.bind.action] : []));
    expect(buttons).toContain('$flow.book_room');
    t.host.answer = 'accept';
    await t.tap('$flow.book_room');
    expect(shown(t).step).toBe('teachback');
  });

  it('negative: coming back to the review by Back and Continue is an entry, and starts at the first part, with no focus request', async () => {
    const { t } = await onLastPart();
    await t.tap('$flow.back');
    expect(shown(t).step).not.toBe('review');
    await t.tap('$flow.continue', { ...GUEST });
    expect(shown(t).step).toBe('review');
    expect(partOf(t).index).toBe(0);
    expect(t.surface.last.io.redraw?.focusAction).toBeUndefined();
  });
});
