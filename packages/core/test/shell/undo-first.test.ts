// D-91 and D-67 on the real hotel flow: a hold that still stands is released before a new one is made,
// inside the new hold's one dialog. If the release is refused, declined or unknown, no new hold is tried.
import { describe, expect, it } from 'vitest';
import { STAY, makeSite, toReview, type SiteBehaviour, type TestSite } from './fake-site';

const DISCLOSE = 'First, this undoes an earlier step you made on this site.';
const said = (t: TestSite, key: string): string | undefined => t.surface.last.io.text(key);
const ran = (t: TestSite): string[] => t.engine.actions.ran.map((r) => r.name);
const refuse = (): unknown => ({ ok: false, code: 'HOLD_GONE', reason: 'Tell the visitor the hold is gone.' });
const lost = (): never => { throw new Error('connection lost'); };

/** A booking at the review, then Change on the stay: the visitor walks the flow again up to the hold. */
async function toSecondHold(behaviour: SiteBehaviour = {}): Promise<TestSite> {
  const t = await makeSite({ behaviour });
  await toReview(t);
  await t.tap('$flow.change', undefined, 'stay');
  await t.tap('$flow.continue', { checkIn: STAY.checkIn });
  await t.tap('$flow.continue', { nights: 3 });
  await t.tap('$flow.continue', { guests: STAY.guests });
  await t.tap('$flow.choose', { room: 'garden' });
  expect(t.at()).toBe('room_details');
  return t;
}

describe('changing the stay after a hold (D-91)', () => {
  it('releases the old hold and makes the new one, behind ONE dialog that says so (D-67)', async () => {
    const t = await toSecondHold();
    const before = t.host.requests.length;
    await t.tap('$flow.hold_room');
    expect(t.host.requests).toHaveLength(before + 1);
    expect(t.host.requests.at(-1)?.paragraphs).toContain(DISCLOSE);
    const names = ran(t);
    const second = names.lastIndexOf('hold_room');
    expect(names[second - 1]).toBe('release_hold');
    expect(names.filter((n) => n === 'hold_room')).toHaveLength(2);
    expect(t.at()).toBe('guest_details'); // the new quote is read on the way
    expect(ran(t)).toContain('quote_stay');
    expect(t.failures).toEqual([]);
  });

  it('then books the new stay: one more dialog, the booking, no further release', async () => {
    const t = await toSecondHold();
    await t.tap('$flow.hold_room');
    await t.tap('$flow.continue', { guestName: 'Asha Rao', guestEmail: 'asha@example.com' });
    await t.tap('$flow.book_room');
    expect(t.at()).toBe('result');
    expect(ran(t).filter((n) => n === 'release_hold')).toHaveLength(1);
    expect(t.host.requests).toHaveLength(3);
  });

  it('the first hold has no disclosure: nothing stands yet', async () => {
    const t = await makeSite();
    await toReview(t);
    expect(t.host.requests[0]?.paragraphs ?? []).not.toContain(DISCLOSE);
    expect(ran(t)).not.toContain('release_hold');
  });

  it('a release the site refuses stops there: no new hold, and the visitor is told in the generic words', async () => {
    const t = await toSecondHold({ release: refuse });
    await t.tap('$flow.hold_room');
    expect(ran(t).filter((n) => n === 'hold_room')).toHaveLength(1);
    expect(t.at()).toBe('hold');
    expect(t.surface.status_).toBe(said(t, 'status.failed'));
    expect(JSON.stringify(t.surface.statuses)).not.toContain('Tell the visitor'); // the site's assistant words never show
  });

  it('after a refused release the visitor can try again, and the second try releases and holds', async () => {
    let calls = 0;
    const t = await toSecondHold({ release: () => (++calls === 1 ? refuse() : { ok: true }) });
    await t.tap('$flow.hold_room');
    await t.tap('$flow.hold_room');
    expect(calls).toBe(2);
    expect(ran(t).filter((n) => n === 'hold_room')).toHaveLength(2);
    expect(t.at()).toBe('guest_details');
    expect(t.surface.status_).toBeNull();
  });

  it('declining the one dialog changes nothing: no release, no new hold', async () => {
    const t = await toSecondHold();
    t.host.answer = 'decline';
    await t.tap('$flow.hold_room');
    expect(ran(t)).not.toContain('release_hold');
    expect(ran(t).filter((n) => n === 'hold_room')).toHaveLength(1);
    expect(t.site.store.state().notice).toBe('declined');
    expect(t.host.requests.at(-1)?.paragraphs).toContain(DISCLOSE);
  });

  it('a release with an unknown outcome is never retried and no new hold is tried; the flow is still_unknown', async () => {
    const t = await toSecondHold({ release: lost });
    await t.tap('$flow.hold_room');
    expect(ran(t).filter((n) => n === 'release_hold')).toHaveLength(1);
    expect(ran(t).filter((n) => n === 'hold_room')).toHaveLength(1);
    expect(t.site.store.state().phase).toBe('still_unknown');
    expect(t.surface.status_).toBe(said(t, 'status.unknown'));
    expect(t.host.requests.at(-1)?.paragraphs).toContain(DISCLOSE);
  });
});
