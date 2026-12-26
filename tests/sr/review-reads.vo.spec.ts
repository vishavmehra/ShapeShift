/**
 * SR-2 (a new line for docs/testing.md §8.5; invariants I4 and I8): the review screen is read through with VO+Right,
 * and what VoiceOver says holds every price line, in order with the total last, and the locked cancellation term
 * (sites/hotel/glossary.json) in the glossary's own words.
 */
import { BUTTON, driveTo, QUOTE } from '../support/gate';
import { lockedTerm } from './lib/copy';
import { SR_MODES, openShaped, titleOf } from './lib/walk';
import { SILENT, amountRe, firstSaid, lastSaid, readUntil, settle } from './lib/speech';
import { expectTranscript } from './lib/transcript';
import { expect, skipUnlessVoiceOver, test } from './lib/vo';

skipUnlessVoiceOver();

for (const mode of SR_MODES) {
  test(`${mode}: the review reads the price lines in order, the total last, and the locked term`, async ({ page, voiceOver }) => {
    await openShaped(page, voiceOver, mode);
    await driveTo(page, 'book'); // the review, with "Book" not pressed

    // VoiceOver's cursor is on the h1 that took focus: take its arrival from the log, then walk to the "Book" button.
    const title = await titleOf(page);
    const spoken = await settle(voiceOver);
    const arrived = lastSaid(spoken, title);
    expect(arrived, `"${title}" was said when the review arrived. ${SILENT}`).toBeGreaterThanOrEqual(0);
    const bookLabel = new RegExp(`(${BUTTON.book.source.replace(/^\^|\$$/g, '')}).*button`, 'i');
    const read = [...spoken.slice(arrived), ...(await readUntil(voiceOver, bookLabel))];

    const at = {
      title: firstSaid(read, title),
      room: firstSaid(read, amountRe(QUOTE.roomCost)),
      fee: firstSaid(read, amountRe(QUOTE.cleaningFee)),
      total: firstSaid(read, amountRe(QUOTE.total)),
      term: firstSaid(read, lockedTerm('T.nonRefundable')),
      book: firstSaid(read, bookLabel),
    };
    for (const [line, index] of Object.entries(at)) expect(index, `"${line}" is read between the heading and the Book button`).toBeGreaterThanOrEqual(0);
    expect(at.room, 'room cost before the cleaning fee').toBeLessThan(at.fee);
    expect(at.fee, 'cleaning fee before the total').toBeLessThan(at.total);
    expect(at.total, 'the total before the Book button').toBeLessThan(at.book);

    await expectTranscript('review-reads', mode, read);
  });
}
