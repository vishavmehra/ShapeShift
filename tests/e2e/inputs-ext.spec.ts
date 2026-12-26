/**
 * Voice and head on a shaped hotel screen (scratchpad/integration/ext-handout.txt, B4): the two opt-in controls that
 * shell/ext/voice.ts and head.ts put in the footer strip. In all three engines, in each of the three modes:
 *   - both controls are on the screen the visitor sees, outside #ss-root, and the screen's h1 still has focus (R7);
 *   - nothing is asked of the browser, fetched or opened until the visitor presses: no microphone or camera request, no
 *     voice or head script, no model file, no worker;
 *   - the first press of each loads only its own small script and still asks for no microphone or camera (voice: the
 *     microphone is Talk's; head: the camera is the second press, after the consent line with the size);
 *   - "Not now" leaves the head pointer closed.
 * The page glue that registers the two extensions is the site's (scratchpad/integration/b4/register.txt). Until it is in
 * sites/hotel/js/shaped-start.js, and until the bundle exports voiceExtension and headExtension, this spec adds exactly
 * those lines itself, at the network edge, and says so by running the same page: a page that already has them is not touched.
 * Web Speech is hidden, as it is in Firefox and Safari, so voice's own recognizer is the one under test (Playwright's Chromium
 * crashes the page on SpeechRecognition.available({ processLocally: true }), found 2026-12-22).
 */
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { expectFocusOnScreenHeading } from '../support/focus';
import { chooserButton, MODES, START_PATH, surface } from '../support/gate';
import { register, watch } from '../support/inputs-ext';
import type { Mode } from '../support/gate';

test.describe.configure({ timeout: 180_000 });
/** The shaped boot in Firefox and WebKit is slow with three engines on one machine; this page also serves the bundle unminified. */
const SHAPED_MS = 90_000;

/**
 * The shaped screen, or (WebKit only) the core's refusal of it. The core audits every screen in a sandbox and shows nothing it
 * could not audit; in WebKit on Windows the live audit fails on the lean and one-step screens with or without these controls
 * (docs/bugs.md B-126), and the page then stays the original. That is recorded as an annotation and a skip, as steward.spec.ts does.
 */
async function openShaped(page: Page, mode: Mode): Promise<void> {
  let refused = false;
  page.on('console', (message) => void (refused ||= message.text().startsWith('Screen refused:')));
  await page.goto(START_PATH, { waitUntil: 'networkidle' });
  await chooserButton(page, mode).click();
  const heading = surface(page).getByRole('heading', { level: 1 });
  await expect.poll(async () => refused || (await heading.isVisible()), { timeout: SHAPED_MS }).toBe(true);
  if (refused && test.info().project.name.includes('webkit')) {
    test.info().annotations.push({ type: 'audit-refused', description: 'WebKit: the live audit refused the screen (fail closed, B-126); the original page stayed' });
    test.skip(true, 'WebKit: the live audit refused the screen (B-126)');
  }
  await expect(heading).toBeVisible();
}

const FILES = /shapeshift-(voice|head)|\/models\/|\.(onnx|task|wasm)$|worker/i;
const footer = (page: Page) => page.locator('[data-ss-footer]');
const voiceOn = (page: Page) => footer(page).getByRole('button', { name: 'Turn on voice', exact: true });
const headOn = (page: Page) => footer(page).getByRole('button', { name: 'Turn on head pointer', exact: true });

for (const mode of MODES) {
  test(`${mode}: the voice and head controls are on the shaped screen, closed, and nothing is asked for`, async ({ page }) => {
    const seen = await watch(page);
    await register(page);
    await openShaped(page, mode);
    await expect(voiceOn(page)).toBeVisible();
    await expect(headOn(page)).toBeVisible();
    await expect(footer(page).getByText('Your speech is understood on this device and is not sent anywhere.')).toBeVisible();
    expect(await surface(page).locator('ss-voice-control, ss-head-control').count()).toBe(0); // outside the audited screen
    await expectFocusOnScreenHeading(page);
    expect(await seen.media()).toBe(0);
    expect(seen.requests().filter((p) => FILES.test(p))).toEqual([]);
  });
}

test('the first press of each loads only its own small script, and still asks for no microphone and no camera', async ({ page }) => {
  const seen = await watch(page);
  await register(page);
  await openShaped(page, 'large-simple');
  await voiceOn(page).click();
  await expect(footer(page).getByRole('status').first()).not.toHaveText('Voice is off.', { timeout: SHAPED_MS }); // the script is fetched first
  expect(seen.requests().filter((p) => FILES.test(p))).toEqual(['/shapeshift/shapeshift-voice.js']);
  expect(await seen.media()).toBe(0); // the microphone is Talk's, never the first press

  await headOn(page).click();
  await expect(footer(page).getByRole('button', { name: 'Download and start', exact: true })).toBeVisible({ timeout: SHAPED_MS }); // the script is fetched first
  await expect(footer(page).getByText(/Your camera is used on this device only\./)).toBeVisible();
  await expect(footer(page).getByText(/one-time download of about \d+ MB/)).toBeVisible();
  expect(seen.requests().filter((p) => FILES.test(p)).sort()).toEqual(['/shapeshift/shapeshift-head.js', '/shapeshift/shapeshift-voice.js']);
  expect(await seen.media()).toBe(0); // the camera is the second press

  await footer(page).getByRole('button', { name: 'Not now', exact: true }).click();
  await expect(headOn(page)).toBeVisible();
  expect(await seen.media()).toBe(0);
  expect(seen.requests().filter((p) => /\/models\/|\.(onnx|task|wasm)$/i.test(p))).toEqual([]);
});
