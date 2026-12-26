/**
 * A booking in Hindi, in Chromium, Firefox and WebKit (roadmap P0 #19): the real catalog with the
 * Hindi core and hotel tables, the hotel glossary and locale hi-IN, on a page whose <html> says
 * lang="hi". Three screens of the hotel booking: dates and guests, the free rooms, the review with
 * rupees and a locked term. Each must commit, focus its h1, show Hindi with no copy key and no raw
 * token on screen, and pass axe with no violation and nothing undecided. Automated checks cover only
 * part of WCAG: a pass here is not a compliance claim, and the Hindi text is machine-drafted until a
 * fluent reviewer signs it off (meta.reviewedBy is "pending").
 * Run: npm run test:i18n
 */
import { expect, test } from '@playwright/test';
import { expectAxeCleanWithin } from '../support/a11y';
import { asPlan, base, fixtureUrl, heading, rootText, run } from './support';

test.beforeEach(async ({ page }, info) => {
  await page.goto(fixtureUrl(info.project.testDir));
});

const rooms = ['Garden room', 'Sea view room', 'Harbour suite', 'Courtyard single', 'Family room'].map((name, i) => ({
  id: `r${i + 1}`, name, pricePerNight: 4200 + 100 * i,
}));

const SCREENS = [
  {
    name: 'dates and guests',
    h1: 'आप कब पहुँचेंगे?',
    plan: asPlan({
      ...base, step: 'dates', class: 'C3',
      nodes: [
        heading('step.dates.title'),
        { c: 'ss-date', label: 'step.dates.title', hint: 'step.dates.hint', bind: { field: 'checkIn' } },
        { c: 'ss-stepper', label: 'step.guests.title', min: 1, max: 4, bind: { field: 'guests' } },
        { c: 'ss-button', label: 'action.next.label', variant: 'primary', bind: { action: '$flow.next' } },
      ],
    }),
    data: {},
    // The component's own words and the Intl month names come from the same Hindi table.
    shows: ['दिन', 'महीना', 'वर्ष', 'मार्च', 'जैसे, 14 मार्च', 'कितने मेहमान?', 'घटाएँ', 'बढ़ाएँ', 'आगे'],
  },
  {
    name: 'free rooms',
    h1: '5 कमरे खाली हैं',
    plan: asPlan({
      ...base, step: 'choose_room', class: 'C3',
      nodes: [
        heading('step.room.title', { N1: '$data.search_rooms.count' }),
        { c: 'ss-choice-cards', bind: { action: '$flow.choose' }, items_from: '$data.search_rooms.rooms', limit: 3,
          item: { title: '$item.name', lines: ['step.room.card.price'], button: 'action.choose.label' } },
        { c: 'ss-more-details', text: 'step.room.more', count: '$hidden.count', params: { N1: '$hidden.count' } },
      ],
    }),
    data: { search_rooms: { count: 5, rooms } },
    shows: ['Garden room', '₹4,200 प्रति रात', 'चुनें', 'और कमरे (2)'],
  },
  {
    name: 'review with rupees and a locked term',
    h1: 'अपनी बुकिंग जाँचें', // sites/hotel/copy/hi.json step.review.title (docs/content.md §Hindi still says 'सब कुछ जाँच लें'; wording pending the Hindi reviewer)
    plan: asPlan({
      ...base, step: 'review', class: 'C3',
      nodes: [
        heading('step.review.title'),
        { c: 'ss-review', groups: [{
          id: 'stay', label: 'review.group.stay',
          lines: [
            { term: 'review.term.room', value: '$data.quote.roomName' },
            { term: 'review.term.arrival', value: '$data.quote.checkIn' },
            { term: 'review.term.cleaning', value: '$data.quote.cleaningFee', kind: 'price' },
            { term: 'review.term.total', value: '$data.quote.total', kind: 'total' },
            { term: 'review.term.cancellation', value: '$data.quote.cancellation' },
          ],
          change: { label: 'action.change.label', action: '$flow.change' },
        }] },
        { c: 'ss-button', label: 'action.book_room.commit', variant: 'primary', bind: { action: '$flow.book_room' } },
      ],
    }),
    extra: Object.fromEntries(
      [['room', 'कमरा'], ['arrival', 'पहुँचने का दिन'], ['cleaning', 'सफ़ाई शुल्क'], ['total', 'कुल'], ['cancellation', 'रद्दीकरण']]
        .map(([k, text]) => [`review.term.${k}`, { text, noModel: true }]),
    ),
    data: { quote: { roomName: 'Garden room', checkIn: '2027-03-14', cleaningFee: 600, total: 125000, cancellation: 'T.freeCancel48' } },
    // Indian grouping, the date day-first with a Hindi month, the locked term from the glossary's hi column.
    shows: ['₹600', '₹1,25,000', '14 मार्च', 'आगमन से 48 घंटे पहले तक मुफ़्त रद्दीकरण', 'आपका ठहरना बदलें', 'यह कमरा बुक करें'],
  },
] as const;

for (const screen of SCREENS) {
  test.describe(screen.name, () => {
    test.beforeEach(async ({ page }) => {
      const out = await run(page, { plan: screen.plan, data: screen.data, generation: 1, ...('extra' in screen ? { extra: screen.extra } : {}) });
      expect(out.errors).toEqual([]);
      expect(out.outcome).toBe('committed');
    });

    test('commits under lang="hi", with focus on the new h1 in Hindi', async ({ page }) => {
      expect(await page.evaluate(() => document.documentElement.lang)).toBe('hi');
      await expect(page.locator('#ss-root')).toBeVisible();
      await expect(page.locator('#original')).toBeHidden();
      await expect(page.locator('#ss-root h1')).toHaveCount(1);
      expect(await page.evaluate(() => `${document.activeElement?.tagName}|${document.activeElement?.closest('main')?.id}|${document.activeElement?.textContent}`))
        .toBe(`H1|ss-root|${screen.h1}`);
    });

    test('shows the Hindi words, the formatted values and no copy key or raw token', async ({ page }) => {
      const text = await rootText(page);
      for (const word of screen.shows) expect(text, word).toContain(word);
      expect(text).toMatch(/\p{Script=Devanagari}/u);
      expect(text).not.toContain('⟦');
      const leaked = await page.evaluate((t) => window.ssHi.keys().filter((k) => t.includes(k)), text);
      expect(leaked).toEqual([]); // a missing key renders as the key itself
    });

    test('axe finds no violation and nothing undecided', async ({ page }) => {
      await expectAxeCleanWithin(page, '#ss-root', `hi ${screen.name}`);
    });
  });
}
