// D-115: every press goes through the intent bus. A press on a screen that has been replaced, or made
// while an earlier press is still being answered (its confirm, receipt or reconcile), is dropped. It
// is never queued, so a double Continue cannot advance two steps and a second Book cannot ask twice (R3).
import { describe, expect, it } from 'vitest';
import type { DialogDecision } from '../../src/catalog/ss-dialog-presenter';
import type { Targets } from '../../src/input/intent-bus';
import { STAY, makeSite, toReview } from './fake-site';

describe('a press the bus refuses', () => {
  /** The visitor changes the stay: every answer is still there, so each Continue could advance on its own. */
  async function atDatesAgain() {
    const t = await makeSite();
    await toReview(t);
    await t.tap('$flow.change', undefined, 'stay');
    expect(t.at()).toBe('dates');
    return t;
  }

  it('a second Continue before the first is answered does not advance a second step', async () => {
    const t = await atDatesAgain();
    const io = t.surface.last.io;
    const first = io.onTap({ action: '$flow.continue' });
    const second = io.onTap({ action: '$flow.continue' });
    expect(await second).toBe(false);
    await first;
    await t.site.idle();
    expect(t.at()).toBe('nights'); // one step, not two
    expect(t.failures).toEqual([]);
  });

  it('a press on a screen that was replaced does nothing, even after the first press is answered', async () => {
    const t = await atDatesAgain();
    const old = t.surface.last.io;
    await t.tap('$flow.continue');
    expect(t.at()).toBe('nights');
    expect(old.isCurrent()).toBe(false);
    expect(await old.onTap({ action: '$flow.continue' })).toBe(false);
    expect(t.at()).toBe('nights');
  });

  it('a second Book while the first one waits on its dialog asks nothing more and books once', async () => {
    const t = await makeSite();
    await toReview(t);
    let answer: (d: DialogDecision) => void = () => undefined;
    t.host.present = () => new Promise<DialogDecision>((resolve) => void (answer = resolve));
    const dialogs = t.host.requests.length;
    const io = t.surface.last.io;
    const first = io.onTap({ action: '$flow.book_room' });
    for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0)); // the dialog is open
    expect(await io.onTap({ action: '$flow.book_room' })).toBe(false);
    answer('accept');
    await first;
    await t.site.idle();
    expect(t.engine.actions.ran.filter((r) => r.name === 'book_room')).toHaveLength(1);
    expect(t.host.requests.length).toBe(dialogs); // our fake present() above replaced the recording one
    expect(t.at()).toBe('result');
  });

  it('after the first press is answered the next one is allowed again', async () => {
    const t = await makeSite({ mode: 'one-step' }); // one question a screen: lean and large-simple ask these together (D-156)
    await t.tap('$flow.continue', { checkIn: STAY.checkIn });
    await t.tap('$flow.continue', { nights: 2 });
    expect(t.at()).toBe('guests');
  });
});

describe('the bus the shell exposes', () => {
  it('has no target without a DOM: an intent to press finds nothing', async () => {
    const t = await makeSite();
    expect(t.site.bus.emit({ kind: 'activate' }, 'keyboard')).toEqual({ ok: false, reason: 'no-target' });
  });

  it('an intent presses through the same door and names its modality in the flow log', async () => {
    let press: () => void = () => undefined;
    const targets: Targets = { activate: () => press, back: () => undefined, more: () => undefined, choice: () => undefined };
    const t = await makeSite({ options: { targets } });
    press = () => void t.surface.last.io.onTap({ action: '$flow.continue', values: { checkIn: STAY.checkIn, nights: STAY.nights, guests: STAY.guests } });
    expect(t.site.bus.emit({ kind: 'activate' }, 'keyboard')).toEqual({ ok: true, tap: true });
    await t.site.idle();
    const answered = t.site.store.events().find((e) => e.type === 'FieldAnswered' && e.field === 'checkIn');
    expect(answered).toMatchObject({ via: 'keyboard' });
    expect(t.at()).toBe('choose_room'); // lean asks all three questions on one screen (D-156)
  });
});
