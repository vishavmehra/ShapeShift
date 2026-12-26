/**
 * The visitor control surface in real browsers (three engines): "Personalise this site", onboarding by preview,
 * My settings, Show original, Forget me, memory-only and the kill switch, on tests/onboarding/fixture served with
 * the hotel's CSP. Run: npx playwright test -c tests/onboarding/playwright.config.ts onboarding
 * Covers A-016 A-030 A-031 A-033 A-035 A-037 A-089 TD-04 TD-05 FL-51 PRV-01 PRV-04 (flow.md S-01, S-51, S-52).
 */
import { expect, test } from '@playwright/test';
import { SHAPED, dbExists, finish, load, press, state, toSummary } from './helpers';

/** roadmap #14 and design-doc §31: preview choice to profile to first shaped screen in 30 s or less, scripted. */
const ONBOARDING_BUDGET_MS = 30_000;

test.describe('onboarding (flow.md S-01)', () => {
  test('S-01a: preview choice to profile to the first shaped screen in 30 s or less (A-031, A-037)', async ({ page }) => {
    await load(page);
    const started = Date.now();
    await finish(page, 'one-step');
    expect(Date.now() - started).toBeLessThanOrEqual(ONBOARDING_BUDGET_MS);
    expect(await state(page)).toBe('active');
    expect(await page.evaluate(() => window.ssTest.shownMode())).toBe('one-step');
    expect(await dbExists(page)).toBe(true);
  });

  test('S-01d: Screen reader friendly is first in reading order and skips the previews (A-033)', async ({ page }) => {
    await load(page);
    await press(page, 'Personalise this site');
    await expect(page.locator('ss-onboard button').first()).toHaveAccessibleName(/^Screen reader friendly/);
    await press(page, /^Screen reader friendly/);
    await expect(page.getByRole('heading', { name: 'Check your settings' })).toBeFocused(); // no previews, no tap check
    await expect(page.locator('ss-onboard')).not.toContainText('Button size');
    await press(page, 'Use these settings');
    await expect(page.getByRole('heading', { name: SHAPED.lean })).toBeFocused();
  });

  test('S-01b: choose from a list instead; Continue waits for a choice', async ({ page }) => {
    await load(page);
    await press(page, 'Personalise this site');
    await press(page, 'Choose from a list instead');
    await expect(page.getByRole('button', { name: 'Continue' })).toBeDisabled();
    await expect(page.getByText('Choose one to continue.')).toBeVisible();
    await page.getByRole('radio', { name: 'One step at a time' }).check();
    await expect(page.getByRole('button', { name: 'Continue' })).toBeEnabled();
    await expect(page.getByText('Choose one to continue.')).toBeHidden();
    await press(page, 'Continue');
    await expect(page.locator('ss-onboard')).toContainText('One step at a time');
  });

  test('S-01c: Cancel and Escape save nothing and leave the original page', async ({ page }) => {
    await load(page);
    await press(page, 'Personalise this site');
    await press(page, 'Cancel');
    expect(await state(page)).toBe('none');
    await press(page, 'Personalise this site');
    await page.keyboard.press('Escape');
    await expect(page.locator('ss-onboard')).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Personalise this site' })).toBeFocused();
    expect(await state(page)).toBe('none');
    expect(await dbExists(page)).toBe(false);
    await expect(page.locator('#original')).toBeVisible();
  });

  test('A-035: Change beside each line; the look goes back to the previews, the rest change in place', async ({ page }) => {
    await load(page);
    await toSummary(page, 'lean');
    const share = page.getByRole('button', { name: 'Change Share my look' });
    await share.click();
    await expect(page.locator('ss-onboard dl')).toContainText('No');
    await expect(share).toBeFocused();
    await page.getByRole('button', { name: 'Change Button size' }).click();
    await expect(page.getByRole('heading', { name: 'Check how you tap' })).toBeFocused();
    await press(page, 'Skip');
    await expect(page.getByRole('button', { name: 'Change Button size' })).toBeVisible();
    await page.getByRole('button', { name: 'Change How this page looks' }).click();
    await expect(page.getByRole('heading', { name: 'Which is easier for you?' })).toBeFocused();
  });

  test('NEW-15: Language beside the look; Change switches English and Hindi in place, and the choice reaches the shaped page', async ({ page }) => {
    await load(page);
    await toSummary(page, 'lean');
    const change = page.getByRole('button', { name: 'Change Language' });
    await expect(page.locator('ss-onboard dl [lang="en"]')).toHaveText('English');
    await change.click();
    await expect(page.locator('ss-onboard dl [lang="hi"]')).toHaveText('हिन्दी'); // each name is marked as the language it is written in
    await expect(change).toBeFocused();
    await change.click();
    await expect(page.locator('ss-onboard dl [lang="en"]')).toHaveText('English');
    await change.click();
    await press(page, 'Use these settings');
    await expect(page.getByRole('heading', { name: SHAPED.lean })).toBeFocused();
    expect(await page.evaluate(() => window.ssTest.locale())).toBe('hi-IN');
  });

  test.describe('a browser set to Hindi', () => {
    test.use({ locale: 'hi-IN' });
    test('NEW-15: nothing is taken from the browser: the language is the visitor\'s own choice', async ({ page }) => {
      await load(page);
      await toSummary(page, 'lean');
      await expect(page.locator('ss-onboard dl [lang="en"]')).toHaveText('English');
      await press(page, 'Use these settings');
      await expect(page.getByRole('heading', { name: SHAPED.lean })).toBeFocused();
      expect(await page.evaluate(() => window.ssTest.locale())).toBe('');
    });
  });

  test('the whole path works from the keyboard, focus lands on each new h1, Escape returns to the opener (A-030)', async ({ page }) => {
    await load(page);
    // Tab to the button. Firefox and Chromium stop on the skip link first; Safari's default does not tab to links.
    const open = page.getByRole('button', { name: 'Personalise this site' });
    for (let i = 0; i < 3 && !(await open.evaluate((el) => el === document.activeElement)); i += 1) await page.keyboard.press('Tab');
    await expect(open).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('heading', { name: 'Which is easier for you?' })).toBeFocused();
    await page.keyboard.press('Tab'); // Screen reader friendly
    await page.keyboard.press('Tab'); // Standard
    await expect(page.getByRole('button', { name: /^Standard/ })).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('heading', { name: 'Check how you tap' })).toBeFocused();
    await page.keyboard.press('Tab'); // Start
    await page.keyboard.press('Tab'); // Skip: the keyboard way through a check that needs a pointer
    await expect(page.getByRole('button', { name: 'Skip' })).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('heading', { name: 'Check your settings' })).toBeFocused();
    for (let i = 0; i < 6; i += 1) await page.keyboard.press('Tab'); // five Change buttons (look, language, button size, share, remember), then Use these settings
    await expect(page.getByRole('button', { name: 'Use these settings' })).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('heading', { name: SHAPED.lean })).toBeFocused();
    // Show original and back again.
    await page.keyboard.press('Shift+Tab');
    await expect(page.getByRole('button', { name: 'Show original' })).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('heading', { name: 'Book a room' })).toBeFocused();
    await page.keyboard.press('Shift+Tab');
    await expect(page.getByRole('button', { name: 'Back to my version' })).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('heading', { name: SHAPED.lean })).toBeFocused();
    // My settings; Escape closes it and focus returns to the button that opened it.
    await page.keyboard.press('Shift+Tab');
    await page.keyboard.press('Shift+Tab'); // Why this screen sits between My settings and Show original
    await page.keyboard.press('Shift+Tab');
    const settings = page.getByRole('button', { name: 'My settings' });
    await expect(settings).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('heading', { name: 'My settings' })).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(page.locator('ss-preferences')).toHaveCount(0);
    await expect(settings).toBeFocused();
  });

  test('what is saved: sealed in IndexedDB under a key that cannot be exported (A-089, TD-04)', async ({ page }) => {
    await load(page);
    await finish(page, 'large-simple');
    const record = await page.evaluate(
      () =>
        new Promise<{ keyIsCryptoKey: boolean; extractable: boolean; algorithm: string; ctBytes: number; ivBytes: number; leaks: boolean }>((resolve, reject) => {
          const open = indexedDB.open('shapeshift-profile');
          open.onerror = () => reject(open.error);
          open.onsuccess = () => {
            const db = open.result;
            const tx = db.transaction(['key', 'profile'], 'readonly');
            const key = tx.objectStore('key').get('v1');
            const data = tx.objectStore('profile').get('v1');
            tx.oncomplete = () => {
              db.close();
              const k = key.result as CryptoKey;
              const sealed = data.result as { iv: Uint8Array; ct: ArrayBuffer };
              resolve({
                keyIsCryptoKey: k instanceof CryptoKey,
                extractable: k.extractable,
                algorithm: `${k.algorithm.name}-${(k.algorithm as AesKeyAlgorithm).length}`,
                ctBytes: sealed.ct.byteLength,
                ivBytes: sealed.iv.byteLength,
                leaks: /large-simple|preset|updated|share/.test(new TextDecoder('latin1').decode(sealed.ct)),
              });
            };
          };
        }),
    );
    expect(record).toMatchObject({ keyIsCryptoKey: true, extractable: false, algorithm: 'AES-GCM-256', ivBytes: 12, leaks: false });
    expect(record.ctBytes).toBeGreaterThan(16);
  });

  test('a returning visitor sees "Use my settings"; the shaped page starts only when pressed (A-016)', async ({ page }) => {
    await load(page);
    await finish(page, 'large-simple');
    await page.reload();
    await page.evaluate(() => window.ssTest.ready);
    expect(await state(page)).toBe('saved');
    expect(await page.evaluate(() => window.ssTest.started())).toBe(false);
    await expect(page.locator('#original')).toBeVisible();
    await press(page, 'Use my settings');
    await expect(page.getByRole('heading', { name: SHAPED['large-simple'] })).toBeFocused();
    await expect(page.locator('ss-onboard')).toHaveCount(0);
  });
});

test.describe('control (flow.md S-51, S-52; privacy.md §7)', () => {
  test('S-51: Show original is one press away and Back to my version returns', async ({ page }) => {
    await load(page);
    await finish(page);
    await press(page, 'Show original');
    await expect(page.locator('#original')).toBeVisible();
    await expect(page.locator('#ss-root')).toBeHidden();
    expect(await state(page)).toBe('paused');
    await press(page, 'Back to my version');
    await expect(page.locator('#ss-root')).toBeVisible();
    await expect(page.locator('#original')).toBeHidden();
    expect(await state(page)).toBe('active');
  });

  test('My settings changes the look, keeps the answers and the focus, says what changed, and it is remembered (PRV-04, S-50)', async ({ page }) => {
    await load(page);
    await finish(page);
    await page.locator('#shaped-answer').fill('two adults');
    await press(page, 'My settings');
    await press(page, 'Change How this page looks');
    await expect(page.getByRole('radio', { name: 'Standard' })).toBeFocused(); // the disclosure puts focus on the control it opened
    const radio = page.getByRole('radio', { name: 'Large and simple' });
    await page.keyboard.press('ArrowRight');
    await expect(radio).toBeChecked();
    await expect(radio).toBeFocused();
    await expect(page.locator('ss-preferences dl')).toContainText('Large and simple');
    await expect(page.locator('ss-preferences .ss-prefs-changed')).toHaveText('Changed: how this page looks is now Large and simple. Your answers are kept.');
    expect(await page.evaluate(() => window.ssTest.shownMode())).toBe('large-simple');
    await press(page, 'Done');
    await expect(page.getByRole('heading', { name: SHAPED['large-simple'] })).toBeFocused(); // the page behind was redrawn: its h1 takes focus
    await expect(page.locator('#shaped-answer')).toHaveValue('two adults');
    await page.reload();
    await page.evaluate(() => window.ssTest.ready);
    await press(page, 'Use my settings');
    await expect(page.getByRole('heading', { name: SHAPED['large-simple'] })).toBeFocused();
  });

  test('NEW-15: My settings changes the language at once, says so, keeps the answers and the focus, and it is remembered', async ({ page }) => {
    await load(page);
    await finish(page);
    await page.locator('#shaped-answer').fill('two adults');
    await press(page, 'My settings');
    await press(page, 'Change Language');
    const list = page.getByRole('combobox', { name: 'Language' });
    await expect(list).toBeFocused(); // the disclosure puts focus on the control it opened
    await list.selectOption('hi-IN');
    await expect(page.locator('ss-preferences .ss-prefs-changed')).toHaveText('Changed: the language is now हिन्दी. Your answers are kept.');
    expect(await page.evaluate(() => window.ssTest.locale())).toBe('hi-IN');
    await press(page, 'Done');
    await expect(page.getByRole('heading', { name: SHAPED.lean })).toBeFocused(); // the page behind was redrawn: its h1 takes focus
    await expect(page.locator('#shaped-answer')).toHaveValue('two adults');
    await page.reload();
    await page.evaluate(() => window.ssTest.ready);
    await press(page, 'Use my settings');
    await expect(page.getByRole('heading', { name: SHAPED.lean })).toBeFocused();
    expect(await page.evaluate(() => window.ssTest.locale())).toBe('hi-IN');
  });

  test('Why this screen: only while the shaped page shows; the dialog says in words how the screen was made, and Done gives focus back', async ({ page }) => {
    await load(page);
    await expect(page.getByRole('button', { name: 'Why this screen' })).toHaveCount(0); // nothing shaped yet
    await finish(page);
    const why = page.getByRole('button', { name: 'Why this screen' });
    await why.click();
    await expect(page.getByRole('heading', { name: 'Why this screen', level: 1 })).toBeFocused();
    const dialog = page.locator('ss-why-screen');
    await expect(dialog).toContainText('Made ahead of time by the site and shipped with it.');
    await expect(dialog).toContainText('Every screen is checked before it is shown.');
    await expect(dialog).toContainText('This stays on this device. It describes the screen, not you.');
    await page.keyboard.press('Escape');
    await expect(page.locator('ss-why-screen')).toHaveCount(0);
    await expect(why).toBeFocused();
    await press(page, 'Show original');
    await expect(page.getByRole('button', { name: 'Why this screen' })).toHaveCount(0); // the original page is showing
  });

  test('why: false (the Steward): no Why this screen button in any state, the other buttons and their order are unchanged', async ({ page }) => {
    await load(page, '?why=off');
    const strip = page.locator('ss-personalise-button');
    await expect(strip).toHaveAttribute('no-why', '');
    await finish(page);
    const names = (): Promise<string[]> => strip.getByRole('button').allInnerTexts();
    expect(await names()).toEqual(['My settings', 'Show original']); // shaped page showing: the strip, minus Why
    await expect(page.getByRole('button', { name: 'Why this screen' })).toHaveCount(0);
    await press(page, 'Show original');
    expect(await names()).toEqual(['My settings', 'Back to my version']);
    await press(page, 'Back to my version');
    expect(await names()).toEqual(['My settings', 'Show original']);
  });

  test('memory-only chosen during onboarding: nothing is written and the visitor is told', async ({ page }) => {
    await load(page);
    await toSummary(page, 'lean');
    await press(page, 'Change Remember on this device');
    await expect(page.locator('ss-onboard dl')).toContainText('Not kept. Your settings stay only while this page is open.');
    await press(page, 'Use these settings');
    await expect(page.getByRole('heading', { name: SHAPED.lean })).toBeFocused();
    expect(await dbExists(page)).toBe(false);
    await expect(page.getByRole('status')).toHaveText('Your settings are kept only while this page is open.');
    await page.reload();
    await page.evaluate(() => window.ssTest.ready);
    expect(await state(page)).toBe('none');
  });

  test('memory-only switched on in My settings deletes the copy on the device; off writes it again', async ({ page }) => {
    await load(page);
    await finish(page);
    expect(await dbExists(page)).toBe(true);
    await press(page, 'My settings');
    await press(page, 'Change Remember on this device');
    const box = page.getByRole('checkbox', { name: "Don't remember on this device" });
    await box.check();
    await expect.poll(() => dbExists(page)).toBe(false);
    await box.uncheck();
    await expect.poll(() => dbExists(page)).toBe(true);
  });

  test('a browser that cannot store: the line is a fact, nothing to change, and the page still works (B-07)', async ({ page }) => {
    await load(page, '?store=unavailable');
    await toSummary(page, 'lean');
    await expect(page.locator('ss-onboard dl')).toContainText('This browser cannot keep settings. They stay only while this page is open.');
    await expect(page.getByRole('button', { name: 'Change Remember on this device' })).toHaveCount(0);
    await press(page, 'Use these settings');
    await expect(page.getByRole('heading', { name: SHAPED.lean })).toBeFocused();
    await expect(page.getByRole('status')).toHaveText('Your settings are kept only while this page is open.');
    expect(await dbExists(page)).toBe(false);
  });

  test('S-52: Forget me asks first, and "No, keep them" deletes nothing', async ({ page }) => {
    await load(page);
    await finish(page);
    await press(page, 'My settings');
    await press(page, 'Forget me');
    await expect(page.getByRole('heading', { name: 'Delete your settings?' })).toBeFocused();
    await press(page, 'No, keep them');
    await expect(page.getByRole('button', { name: 'Forget me' })).toBeFocused(); // back where the visitor was
    expect(await dbExists(page)).toBe(true);
    expect(await state(page)).toBe('active');
  });

  test('S-52: Forget me leaves nothing: database, key, vault, our session and local keys (FL-51, PRV-04)', async ({ page }) => {
    await load(page);
    await page.evaluate(() => {
      window.sessionStorage.setItem('ss.flow', '{}');
      window.sessionStorage.setItem('seabreeze.draft', 'x');
      window.sessionStorage.setItem('theme', 'dark');
      window.localStorage.setItem('shapeshift.plan', 'y');
      window.localStorage.setItem('seabreeze.last', 'z');
      window.localStorage.setItem('consent', 'yes');
    });
    await finish(page, 'one-step');
    expect(await dbExists(page)).toBe(true);
    expect(await page.evaluate(() => window.ssTest.vaultSize())).toBe(1);
    await press(page, 'My settings');
    await press(page, 'Forget me');
    await press(page, 'Yes, delete my settings');
    await expect(page.locator('ss-preferences')).toHaveCount(0);
    await expect(page.getByRole('heading', { name: 'Book a room' })).toBeFocused();
    await expect(page.getByRole('status')).toHaveText('Your settings were deleted.');
    await expect(page.getByRole('button', { name: 'Personalise this site' })).toBeVisible();
    expect(await dbExists(page)).toBe(false);
    expect(await page.evaluate(() => window.ssTest.vaultSize())).toBe(0);
    expect(await page.evaluate(() => window.ssTest.keys())).toEqual({ session: ['theme'], local: ['consent'] });
    expect(await state(page)).toBe('none');
    await page.reload();
    await page.evaluate(() => window.ssTest.ready);
    expect(await state(page)).toBe('none');
    expect(await dbExists(page)).toBe(false);
  });

  test('the kill switch ?shapeshift=off mounts nothing and deletes nothing (A-030)', async ({ page }) => {
    await load(page);
    await finish(page);
    await load(page, '?shapeshift=off');
    expect(await state(page)).toBe('off');
    await expect(page.locator('ss-personalise-button')).toHaveCount(0);
    await expect(page.locator('ss-onboard, ss-preferences')).toHaveCount(0);
    await expect(page.locator('#original')).toBeVisible();
    expect(await page.evaluate(() => window.ssTest.started())).toBe(false);
    expect(await dbExists(page)).toBe(true); // the switch is not Forget me
    await load(page);
    expect(await state(page)).toBe('saved');
  });

  test('the kill switch on a first visit leaves no database behind', async ({ page }) => {
    await load(page, '?shapeshift=off');
    expect(await dbExists(page)).toBe(false);
  });
});

test('the whole journey makes no request beyond the page, sends no body, and breaks no CSP or Trusted Types rule (PRV-01)', async ({ page }) => {
  const seen: { url: string; method: string; body: boolean }[] = [];
  page.on('request', (r) => seen.push({ url: r.url(), method: r.method(), body: r.postData() !== null }));
  await load(page);
  await finish(page, 'large-simple');
  await press(page, 'My settings');
  await press(page, 'Change How this page looks');
  await page.getByRole('radio', { name: 'One step at a time' }).focus();
  await page.keyboard.press('Space');
  await press(page, 'Forget me');
  await press(page, 'Yes, delete my settings');
  const origin = new URL(page.url()).origin;
  expect(seen.length).toBeGreaterThan(0);
  for (const r of seen) {
    expect(new URL(r.url).origin).toBe(origin);
    expect(r).toMatchObject({ method: 'GET', body: false });
    expect(new URL(r.url).search).toBe('');
  }
  expect(await page.evaluate(() => window.ssTest.violations())).toEqual([]);
});
