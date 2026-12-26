/**
 * SR-0 (docs/design-doc.md §32, gap A-100, T-853, T-906; testing.md §8.5): what VoiceOver says when the hotel's home page loads is
 * what the site's own page said before SHAPESHIFT, plus one new thing, the "Personalise this site" button. Nothing else is read
 * out, nothing steals focus, and no live region speaks on load. The page is read twice, from the top with VO+Right:
 *   - with the kill switch (`?shapeshift=off`): the page as the site wrote it, no strip mounted
 *   - as a visitor opens it: the same page with the strip
 * The second read, minus the phrases of the strip's button, must be the first read, word for word. Both are recorded as transcripts
 * (`page-load.original.txt`, `page-load.with-shapeshift.txt`) for a person who has listened to them to commit.
 * Mac only (VoiceOver); everywhere else it is skipped with the reason, never passed.
 */
import { START_PATH } from '../support/gate';
import { SILENT, readUntil } from './lib/speech';
import { expectTranscript } from './lib/transcript';
import { expect, skipUnlessVoiceOver, test } from './lib/vo';
import type { VoiceOver } from './lib/vo';
import type { Page } from '@playwright/test';

skipUnlessVoiceOver();

/** The page is read down to the mode chooser's first button, which is on every home page the hotel serves. */
const CHOOSER = /Standard/i;
const STRIP_WORDS = /Personalise this site/i;
const KILL_SWITCH = '?shapeshift=off';

/** Text held by any live region (role status, alert or an aria-live attribute) right now. */
const liveText = (page: Page): Promise<string[]> =>
  page.evaluate(() =>
    Array.from(document.querySelectorAll('[role="status"], [role="alert"], [aria-live]'))
      .map((el) => (el.textContent ?? '').trim())
      .filter((text) => text !== ''),
  );

async function readHome(page: Page, vo: VoiceOver, query: string): Promise<string[]> {
  await page.goto(`${START_PATH}${query}`, { waitUntil: 'networkidle' });
  if (query === '') await page.getByRole('button', { name: 'Personalise this site' }).waitFor({ state: 'visible' }); // the strip is up before the read starts
  await vo.navigateToWebContent();
  expect(await liveText(page), 'no live region speaks on load').toEqual([]);
  return readUntil(vo, CHOOSER);
}

test('the home page read from the top is the site\'s own page plus the Personalise button, and nothing is announced or focused on load', async ({ page, voiceOver }) => {
  const original = await readHome(page, voiceOver, KILL_SWITCH);
  expect(original.length, `${SILENT} (the page as the site wrote it)`).toBeGreaterThan(2);
  const active = await page.evaluate(() => document.activeElement?.tagName ?? '');
  expect(active, 'SHAPESHIFT did not move focus on load').toBe('BODY');

  const withShapeshift = await readHome(page, voiceOver, '');
  expect(withShapeshift.length, `${SILENT} (the page with the control strip)`).toBeGreaterThan(2);
  expect(await page.evaluate(() => document.activeElement?.tagName ?? ''), 'SHAPESHIFT did not move focus on load').toBe('BODY');
  expect(withShapeshift.some((phrase) => STRIP_WORDS.test(phrase)), 'the strip button is read: it is the one thing added').toBe(true);
  expect(
    withShapeshift.filter((phrase) => !STRIP_WORDS.test(phrase)),
    'everything else VoiceOver reads is what the page said before',
  ).toEqual(original);

  await expectTranscript('page-load', 'original', original);
  await expectTranscript('page-load', 'with-shapeshift', withShapeshift);
});
