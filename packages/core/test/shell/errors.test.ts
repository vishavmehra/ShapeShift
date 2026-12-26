// D-129 / WCAG 3.3.1: a press that cannot go on says why. The same page is built again with an
// ss-error-summary node (so it passes the same checks and audit), and the shell hands the surface the
// words for each field that needs an answer. The words come from copy keys only (R4), never from what
// the visitor typed (R6).
import { describe, expect, it } from 'vitest';
import type { CopyTableFile } from '../../src/types/copy';
import { hotelCopyFile, GUEST, STAY, fieldsOf, makeSite, toGuest } from './fake-site';

/** The hotel's copy without its own words for these fields, so the engine's generic words are what is said. */
const generic = Object.fromEntries(
  Object.entries(hotelCopyFile).filter(([k]) => !/^error\.(checkIn|nights|guests|room|guestName|guestEmail)\./.test(k)),
) as unknown as CopyTableFile;

const summaryOf = (t: Awaited<ReturnType<typeof makeSite>>) => t.surface.last.plan.nodes.filter((n) => n.c === 'ss-error-summary');

describe('a refused Continue on the guest details', () => {
  it('empty name and email: the same step again, an error summary first, one message per field', async () => {
    const t = await makeSite();
    await toGuest(t);
    const shown = t.surface.shown.length;
    expect(await t.tap('$flow.continue', { guestName: '', guestEmail: '' })).toBe(false);
    expect(t.at()).toBe('guest_details');
    expect(t.surface.shown).toHaveLength(shown + 1);
    const { plan, io } = t.surface.last;
    expect(plan.step).toBe('guest_details');
    expect(plan.nodes[0]?.c).toBe('ss-error-summary');
    expect(summaryOf(t)).toHaveLength(1);
    expect(io.errors?.map((e) => e.field)).toEqual(['guestName', 'guestEmail']);
    expect(fieldsOf(plan)).toEqual(['guestName', 'guestEmail']); // the page itself is unchanged
    expect(t.failures).toEqual([]);
  });

  it('the error summary takes focus, so the status line does not say the same thing in the same tick (S-14)', async () => {
    const t = await makeSite();
    await toGuest(t);
    const said = t.surface.statuses.length;
    await t.tap('$flow.continue', { guestName: '', guestEmail: '' });
    expect(t.surface.last.plan.nodes[0]?.c).toBe('ss-error-summary'); // drawn: focus goes there
    expect(t.surface.statuses.slice(said).filter((s) => s !== null)).toEqual([]);
  });

  it('with no words from the site the generic message names the field by its label, with no value in it', async () => {
    const t = await makeSite({ options: { copyFile: generic } });
    await toGuest(t);
    await t.tap('$flow.continue', { guestName: GUEST.guestName, guestEmail: '' });
    const errors = t.surface.last.io.errors ?? [];
    expect(errors.map((e) => e.field)).toEqual(['guestEmail']); // the name was given and is kept
    const label = t.surface.last.io.text('step.email.title');
    expect(errors[0]?.text).toContain(String(label));
    expect(JSON.stringify(t.surface.shown.map((s) => s.io.errors))).not.toContain(GUEST.guestName);
  });

  it('the site\'s own `error.<field>.required` wins over the generic words', async () => {
    const copyFile = { ...generic, 'error.guestEmail.required': { text: 'Enter your email.' } } as unknown as CopyTableFile;
    const t = await makeSite({ options: { copyFile } });
    await toGuest(t);
    await t.tap('$flow.continue', { guestName: GUEST.guestName, guestEmail: '' });
    expect(t.surface.last.io.errors?.[0]?.text).toBe('Enter your email.');
  });

  it('nothing ran and nothing was asked: no action, no dialog, no model', async () => {
    const t = await makeSite();
    await toGuest(t);
    const ran = t.engine.actions.ran.length;
    const dialogs = t.host.requests.length;
    await t.tap('$flow.continue', { guestName: '', guestEmail: '' });
    expect(t.engine.actions.ran).toHaveLength(ran);
    expect(t.host.requests).toHaveLength(dialogs);
    expect(t.engine.streamCalls).toEqual([]);
  });

  it('once both are given the visitor goes on, and the next screen has no summary', async () => {
    const t = await makeSite();
    await toGuest(t);
    await t.tap('$flow.continue', { guestName: '', guestEmail: '' });
    await t.tap('$flow.continue', { ...GUEST });
    expect(t.at()).toBe('review');
    expect(t.surface.last.io.errors).toBeUndefined();
    expect(summaryOf(t)).toHaveLength(0);
  });

  it('a mode switch while errors are showing draws the page clean', async () => {
    const t = await makeSite();
    await toGuest(t);
    await t.tap('$flow.continue', { guestName: '', guestEmail: '' });
    await t.site.setMode('large-simple');
    expect(t.surface.last.io.errors).toBeUndefined();
    expect(summaryOf(t)).toHaveLength(0);
  });
});

describe('the engine\'s own heading when the site has none', () => {
  it('uses error.summary.title if the site wrote it, else field.error.summary', async () => {
    const site = await makeSite();
    await toGuest(site);
    await site.tap('$flow.continue', { guestName: '', guestEmail: '' });
    expect(summaryOf(site)[0]?.text).toBe('error.summary.title');

    const without = Object.fromEntries(Object.entries(hotelCopyFile).filter(([k]) => k !== 'error.summary.title'));
    const bare = await makeSite({ options: { copyFile: without as unknown as CopyTableFile } });
    await toGuest(bare);
    await bare.tap('$flow.continue', { guestName: '', guestEmail: '' });
    expect(summaryOf(bare)[0]?.text).toBe('field.error.summary');
  });
});

describe('a value that cannot be used', () => {
  it('text where a number is wanted is an invalid answer: said, not stored, nothing runs', async () => {
    const t = await makeSite({ options: { copyFile: generic } });
    expect(await t.tap('$flow.continue', { checkIn: STAY.checkIn, nights: 'two', guests: STAY.guests })).toBe(false);
    expect(t.at()).toBe('dates'); // lean asks all three on one screen: nothing is stored until every answer is usable (D-156)
    expect(t.surface.last.io.errors?.map((e) => e.field)).toEqual(['nights']);
    expect(t.site.store.state().answers).not.toHaveProperty('nights');
    expect(t.surface.last.io.errors?.[0]?.text).toContain('not valid');
  });

  it('an emptied date is a missing answer', async () => {
    const t = await makeSite();
    await t.tap('$flow.continue', { checkIn: '', nights: STAY.nights, guests: STAY.guests });
    expect(t.at()).toBe('dates');
    expect(t.surface.last.io.errors?.map((e) => e.field)).toEqual(['checkIn']);
  });
});

describe('Next on a split page', () => {
  it('one-step mode: Next with the page\'s field empty stays on the page and says so; with an answer it goes on', async () => {
    const t = await makeSite({ mode: 'one-step' });
    await toGuest(t);
    expect(t.surface.last.plan.page).toEqual({ index: 0, count: 2 });
    expect(await t.tap('$flow.next', { guestName: '' })).toBe(false);
    expect(t.surface.last.plan.page).toEqual({ index: 0, count: 2 });
    expect(t.surface.last.io.errors?.map((e) => e.field)).toEqual(['guestName']);
    await t.tap('$flow.next', { guestName: GUEST.guestName });
    expect(t.surface.last.plan.page).toEqual({ index: 1, count: 2 });
    expect(fieldsOf(t.surface.last.plan)).toEqual(['guestEmail']);
    expect(t.surface.last.io.errors).toBeUndefined();
  });

  it('Next with no values at all still needs the page\'s answer', async () => {
    const t = await makeSite({ mode: 'one-step' });
    await toGuest(t);
    expect(await t.tap('$flow.next')).toBe(false);
    expect(t.surface.last.io.errors?.map((e) => e.field)).toEqual(['guestName']);
  });
});
