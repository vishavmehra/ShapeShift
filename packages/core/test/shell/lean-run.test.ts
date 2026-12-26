// D-156 end to end over the real hotel on the fake engine: lean asks arrival, nights and guests on one screen; one
// Continue answers all three and the log still reads step by step; a missing or unusable answer writes nothing;
// Back leaves the screen whole; and large-simple and one-step are what they were.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { FlowEvent } from '../../src/types';
import { LISTED, STAY, fieldsOf, hotelCopyFile, makeSite, toGuest } from './fake-site';
import type { CopyTableFile } from '../../src/types/copy';

const STEPS = ['dates', 'nights', 'guests'];
const stepsEntered = (t: Awaited<ReturnType<typeof makeSite>>): string[] =>
  t.site.store.events().flatMap((e: FlowEvent) => (e.type === 'StepEntered' ? [e.stepId] : []));
const noRunHeading = Object.fromEntries(Object.entries(hotelCopyFile).filter(([k]) => k !== 'step.dates.title.run')) as unknown as CopyTableFile;
const ALL = { checkIn: STAY.checkIn, nights: STAY.nights, guests: STAY.guests };

describe('lean: one screen for arrival, nights and guests', () => {
  it('the first screen is one page with all three questions, its own heading and one primary button', async () => {
    const t = await makeSite({ mode: 'lean' });
    const { plan } = t.surface.last;
    expect(plan.step).toBe('dates');
    expect(plan.page).toBeUndefined();
    expect(fieldsOf(plan)).toEqual(['checkIn', 'nights', 'guests']);
    expect(plan.nodes.filter((n) => n.c === 'ss-heading')).toHaveLength(1);
    expect(plan.nodes.filter((n) => n.c === 'ss-button' && n.variant === 'primary')).toHaveLength(1);
    expect(plan.nodes.some((n) => n.c === 'ss-button' && n.bind?.action === '$flow.back')).toBe(false); // the first screen has no Back
  });

  it('one Continue answers the three, walks the steps in the log, runs the read once and shows the rooms', async () => {
    const t = await makeSite({ mode: 'lean' });
    expect(await t.tap('$flow.continue', ALL)).toBe(true);
    const answered = t.site.store.events().flatMap((e) => (e.type === 'FieldAnswered' ? [e.field] : []));
    expect(answered).toEqual(['checkIn', 'nights', 'guests']);
    expect(stepsEntered(t).slice(0, 5)).toEqual(['dates', 'nights', 'guests', 'search', 'policies']);
    expect(t.engine.actions.ran.map((r) => r.name)).toEqual(['search_rooms', 'get_policies', ...LISTED]);
    expect(t.engine.actions.ran[0]?.args).toEqual(ALL);
    expect(t.at()).toBe('choose_room');
    expect(t.failures).toEqual([]);
  });

  it('no screen is drawn for the steps walked through: the shown steps are the merged screen, then the rooms', async () => {
    const t = await makeSite({ mode: 'lean' });
    await t.tap('$flow.continue', ALL);
    expect(t.surface.shown.map((s) => s.plan.step)).toEqual(['dates', 'choose_room']);
  });

  it('a missing answer writes nothing and says which: the same screen with an error summary', async () => {
    const t = await makeSite({ mode: 'lean' });
    const shown = t.surface.shown.length;
    expect(await t.tap('$flow.continue', { checkIn: STAY.checkIn, nights: '', guests: STAY.guests })).toBe(false);
    expect(t.at()).toBe('dates');
    expect(t.site.store.state().answers).toEqual({});
    expect(t.surface.shown).toHaveLength(shown + 1);
    expect(t.surface.last.io.errors?.map((e) => e.field)).toEqual(['nights']);
    expect(fieldsOf(t.surface.last.plan)).toEqual(['checkIn', 'nights', 'guests']);
    expect(t.engine.actions.ran).toHaveLength(0);
  });

  it('a field left out of the tap counts as missing; so does text where a number is wanted', async () => {
    const t = await makeSite({ mode: 'lean' });
    expect(await t.tap('$flow.continue', { checkIn: STAY.checkIn, nights: STAY.nights })).toBe(false);
    expect(t.surface.last.io.errors?.map((e) => e.field)).toEqual(['guests']);
    expect(await t.tap('$flow.continue', { checkIn: STAY.checkIn, nights: 'two', guests: 'many' })).toBe(false);
    expect(t.surface.last.io.errors?.map((e) => e.field)).toEqual(['nights', 'guests']);
    expect(t.site.store.state().answers).toEqual({});
  });

  it('Back from the rooms lands on the merged screen, with what was typed kept', async () => {
    const t = await makeSite({ mode: 'lean' });
    await t.tap('$flow.continue', ALL);
    await t.tap('$flow.back');
    expect(t.at()).toBe('dates');
    expect(fieldsOf(t.surface.last.plan)).toEqual(['checkIn', 'nights', 'guests']);
    expect(t.site.store.state().answers).toMatchObject(ALL);
    // and Continue again goes through the same door: the read is asked again for the new answers
    await t.tap('$flow.continue', { ...ALL, nights: 3 });
    expect(t.at()).toBe('choose_room');
    expect(t.engine.actions.ran.filter((r) => r.name === 'search_rooms').map((r) => (r.args as Record<string, unknown>)['nights'])).toEqual([2, 3]);
  });

  it('Change "stay" on the review opens the merged screen, and Continue goes on to the rooms', async () => {
    const t = await makeSite({ mode: 'lean' });
    await toGuest(t);
    await t.tap('$flow.continue', { guestName: 'Asha Rao', guestEmail: 'asha@example.com' });
    expect(t.at()).toBe('review');
    await t.tap('$flow.change', undefined, 'stay');
    expect(t.at()).toBe('dates');
    expect(fieldsOf(t.surface.last.plan)).toEqual(['checkIn', 'nights', 'guests']);
    expect(t.failures).toEqual([]);
  });

  it('a site with no heading for the run keeps one step per screen, as before', async () => {
    const t = await makeSite({ mode: 'lean', options: { copyFile: noRunHeading } });
    expect(fieldsOf(t.surface.last.plan)).toEqual(['checkIn']);
    await t.tap('$flow.continue', { checkIn: STAY.checkIn });
    expect(t.at()).toBe('nights');
  });

  it('mid-run in lean (a mode switch at nights): no heading was written for a run that starts there, so that step is alone and the flow goes on', async () => {
    const t = await makeSite({ mode: 'one-step' });
    await t.tap('$flow.continue', { checkIn: STAY.checkIn });
    expect(t.at()).toBe('nights');
    await t.site.setMode('lean');
    expect(t.surface.last.plan.step).toBe('nights');
    expect(fieldsOf(t.surface.last.plan)).toEqual(['nights']);
    await t.tap('$flow.continue', { nights: STAY.nights });
    await t.tap('$flow.continue', { guests: STAY.guests });
    expect(t.at()).toBe('choose_room');
    expect(t.engine.actions.ran[0]?.args).toEqual(ALL);
  });
});

describe('one-step is not touched, large-simple asks what one page of three holds (D-156)', () => {
  it('one-step: one question a screen, the same steps in the same order', async () => {
    const t = await makeSite({ mode: 'one-step' });
    expect(fieldsOf(t.surface.last.plan)).toEqual(['checkIn']);
    await t.tap('$flow.continue', { checkIn: STAY.checkIn });
    expect(fieldsOf(t.surface.last.plan)).toEqual(['nights']);
    await t.tap('$flow.continue', { nights: STAY.nights });
    expect(fieldsOf(t.surface.last.plan)).toEqual(['guests']);
    await t.tap('$flow.back');
    expect(t.at()).toBe('nights');
    expect(stepsEntered(t)).toEqual(['dates', 'nights', 'guests', 'nights']);
  });

  it('large-simple asks the arrival with the nights, then the guests (design-doc §28): a date counts DATE_ROWS of MERGED_PAGE_ROWS', async () => {
    const t = await makeSite({ mode: 'large-simple' });
    expect(fieldsOf(t.surface.last.plan)).toEqual(['checkIn', 'nights']);
    expect(t.surface.last.plan.page).toBeUndefined();
    await t.tap('$flow.continue', { checkIn: STAY.checkIn, nights: STAY.nights });
    expect(t.at()).toBe('guests');
    expect(fieldsOf(t.surface.last.plan)).toEqual(['guests']);
    await t.tap('$flow.back');
    expect(t.at()).toBe('dates'); // one Back leaves the arrival-and-nights screen whole
    await t.tap('$flow.continue', { checkIn: STAY.checkIn, nights: STAY.nights });
    await t.tap('$flow.continue', { guests: STAY.guests });
    expect(t.at()).toBe('choose_room');
  });

  it('large-simple never shows more than its three fields on a page, whatever the window', async () => {
    for (const vp of [260, 320, 480, 844]) {
      const t = await makeSite({ mode: 'large-simple', options: { viewportHeightPx: () => vp } });
      const first = fieldsOf(t.surface.last.plan);
      expect(first.length, `${vp}`).toBeLessThanOrEqual(3);
      expect(first[0]).toBe('checkIn');
    }
  });

  it('whatever the mode and the values a tap sends, the log is a legal walk: the steps entered follow the graph', async () => {
    await fc.assert(
      fc.asyncProperty(fc.constantFrom('lean', 'large-simple', 'one-step'), fc.integer({ min: 1, max: 14 }), fc.integer({ min: 1, max: 6 }), async (mode, nights, guests) => {
        const t = await makeSite({ mode });
        if (mode === 'lean') await t.tap('$flow.continue', { checkIn: STAY.checkIn, nights, guests });
        else if (mode === 'large-simple') {
          await t.tap('$flow.continue', { checkIn: STAY.checkIn, nights });
          await t.tap('$flow.continue', { guests });
        } else {
          await t.tap('$flow.continue', { checkIn: STAY.checkIn });
          await t.tap('$flow.continue', { nights });
          await t.tap('$flow.continue', { guests });
        }
        expect(stepsEntered(t).slice(0, STEPS.length)).toEqual(STEPS);
        expect(t.at()).toBe('choose_room');
        expect(t.engine.actions.ran[0]?.args).toEqual({ checkIn: STAY.checkIn, nights, guests });
      }),
      { numRuns: 8 },
    );
  }, 60_000);
});
