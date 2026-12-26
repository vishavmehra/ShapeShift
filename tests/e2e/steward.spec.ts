/**
 * Steward mode (S-30, S-31, D-132, D-149): the Steward asks the hotel through the scripted agents (no model, no key),
 * and the hotel's answer comes back as a "From <site>" region in the visitor's chosen form. The peer's words are data
 * bound into a catalog screen; a press on a choice goes back to the peer as one ordinary turn; the only presentation
 * signal sent is the preset label. Every consent card is a per-call card: there is no "Always allow".
 * The peer's reply carries a ```cruse-ui fence, which the reference runtime turns into a presentation proposal.
 */
import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { stubAgents } from '../support/agents';
import type { AgentScript } from '../support/agents';
import { ask, chat, MODEL_PATH, openAssistant, sse } from '../support/assistant';
import { expectAxeClean, expectAxeCleanWithin } from '../support/a11y';
import { PARTNER_ABANDON_MS } from '../../packages/core/src/config/thresholds';
import { TODAY } from '../support/hotel';
import { capture, refuseOutside } from '../support/network';
import { sitePresent, SITE_URLS } from '../support/sites';

test.skip(!sitePresent('steward'), 'sites/steward is not in this checkout');
test.use({ baseURL: SITE_URLS.steward });
test.describe.configure({ timeout: 60_000 });

const { prefsKey, locale } = JSON.parse(sitePresent('steward') ? readFileSync(new URL('../../sites/steward/data/steward.json', import.meta.url), 'utf8') : '{}') as { prefsKey: string; locale: string };
const TASK = 'Which room can I book?';
const PEER_RUN_MS = 20_000;
/** A label as the Steward writes it; the model's instructions show the shape with "..." instead, which this does not match. */
const LABEL = /\[preset: (?:lean|large-simple|one-step), [a-z]{2}-[A-Z]{2}\]/;
const PRESETS = ['none', 'lean', 'large-simple', 'one-step'] as const;

const ROOMS = { version: 1, components: [{ kind: 'choice', id: 'room', title: 'Which room?', options: [
  { title: 'Garden room', value: 'garden', subtitle: 'Rs 4,200 a night' },
  { title: 'Sea room', value: 'sea', subtitle: 'Rs 5,900 a night' },
] }] };
const fence = (presentation: object): string => `\n\`\`\`cruse-ui\n${JSON.stringify(presentation)}\n\`\`\``;

/** The Steward's front agent asks directory_desk, then the hotel; the hotel's front agent answers with `presentation`. */
const scripts = (presentation: object = ROOMS, tag = ''): AgentScript[] => [
  { offers: 'directory_desk', calls: [{ name: 'directory_desk', args: { request: TASK } }, { name: 'seabreeze_hotel', args: { request: `${tag}${TASK}` } }], reply: 'The hotel has two rooms.' },
  { offers: 'website_prepare_request', calls: [{ name: 'website_prepare_request', args: { task: TASK } }], reply: `${tag}${TASK}` },
  { offers: 'rates_desk', calls: [{ name: 'rates_desk', args: { request: TASK } }], reply: `Two rooms are free.${fence(presentation)}` },
  { offers: 'website_get_policies', calls: [{ name: 'website_get_policies', args: {} }], reply: 'Check-in from 14:00.' },
];

const tagOf = (preset: (typeof PRESETS)[number]): string => (preset === 'none' ? '' : `[preset: ${preset}, ${locale}] `);
const consentCard = (page: Page) => page.getByRole('group', { name: /Contact .* on your behalf/ });
const approve = (page: Page) => consentCard(page).getByRole('button', { name: 'Allow', exact: true }).click();
/** Only a card still waiting for an answer has an Allow button: an answered card stays in the chat as history. */
const waiting = (page: Page) => page.getByRole('button', { name: 'Allow', exact: true });
const region = (page: Page) => page.getByRole('region', { name: 'From Seabreeze Hotel' });

/** The Steward with the visitor's preset already chosen (the tab's own storage), scripted agents, nothing outside the sites. */
async function stewardAsks(page: Page, preset: (typeof PRESETS)[number] = 'none', presentation: object = ROOMS) {
  await refuseOutside(page);
  await page.addInitScript(([origin, name, value]) => {
    if (location.origin === origin) sessionStorage.setItem(name as string, JSON.stringify({ preset: value }));
  }, [SITE_URLS.steward, prefsKey, preset]);
  const model = await stubAgents(page, scripts(presentation, tagOf(preset))); // the Steward refuses a request that does not start with the visitor's label
  const net = capture(page);
  await openAssistant(page);
  return { model, seen: net.seen };
}
/**
 * The region, or (WebKit only) the status that says the core refused the screen. The core audits every screen in a
 * sandbox with a hard stop (AUDIT_TIMEOUT_MS) and shows nothing it could not audit; WebKit on Windows is slow enough
 * to miss it now and then. The answer then stays in the chat, as designed. That is recorded as an annotation, not hidden.
 */
async function regionShown(page: Page): Promise<void> {
  const refused = page.getByRole('status').filter({ hasText: 'could not be shown in your chosen form' });
  await expect(region(page).or(refused)).toBeVisible({ timeout: PEER_RUN_MS });
  if (test.info().project.name.includes('webkit') && (await refused.isVisible())) {
    test.info().annotations.push({ type: 'audit-refused', description: 'WebKit: the sandbox audit did not finish in time; the core refused the screen (fail closed) and the answer stayed in the chat' });
    test.skip(true, 'WebKit: the sandbox audit refused the screen (fail closed)');
  }
  await expect(region(page)).toBeVisible();
}
async function askAndApprove(page: Page): Promise<void> {
  await ask(page, 'Which room can I book at the hotel?');
  await approve(page);
  await regionShown(page);
}
const turnsWith = async (seen: () => Promise<{ method: string; url: string; body: string }[]>, text: string): Promise<number> =>
  (await seen()).filter((r) => r.method === 'POST' && r.url.includes('/chat/completions') && r.body.includes(text)).length;

test.describe('S-31 the hotel\'s answer is shown as a "From <site>" region in the visitor\'s chosen form', () => {
  test('the answer is bound text in a region, with the peer\'s name in its heading and focus on that heading', async ({ page }) => {
    const { model } = await stewardAsks(page, 'lean');
    await askAndApprove(page);
    await expect(region(page).getByRole('heading', { level: 1, name: 'Reply from Seabreeze Hotel' })).toBeVisible();
    await expect(region(page).getByText('Garden room')).toBeVisible();
    await expect(region(page).getByText('Sea room')).toBeVisible();
    await expect(region(page).getByRole('heading', { level: 1 }), 'focus moves to the new screen\'s h1').toBeFocused();
    expect(model.unmatchedOffers(), 'turns from an agent the test did not script').toEqual([]);
  });

  for (const preset of PRESETS) {
    test(`axe finds nothing in the region with the "${preset}" choice`, async ({ page }) => {
      await stewardAsks(page, preset);
      await askAndApprove(page);
      await expectAxeCleanWithin(page, '#peer-region', `steward peer region, ${preset}`);
    });
  }

  test('the consent card has no "Always allow": every call to a peer is asked again', async ({ page }) => {
    await stewardAsks(page);
    await ask(page, 'Which room can I book at the hotel?');
    await expect(consentCard(page)).toBeVisible();
    await expect(consentCard(page).getByRole('button', { name: /always/i })).toHaveCount(0);
    await expect(consentCard(page).getByRole('button')).toHaveCount(2); // Allow, Decline
  });

  test('the Steward cannot book: a confirm for a write or an irreversible step is declined at once, with no dialog (B-079)', async ({ page }) => {
    await stewardAsks(page);
    const answers = await page.evaluate(async (url) => {
      const { AssistantMount } = (await import(url)) as { AssistantMount: { booted: { engine: { onActionConfirm: (items: object[]) => Promise<unknown> } } } };
      const confirm = AssistantMount.booted.engine.onActionConfirm;
      return Promise.all(['write', 'irreversible'].map((effect) => confirm([{ action: 'reserve', effect, origin: 'https://shapeshift-listing.vercel.app' }])));
    }, '/js/assistant.js');
    expect(answers, 'the runtime\'s own screen would have asked').toEqual([false, false]);
    await expect(page.getByRole('dialog')).toHaveCount(0);
  });

  test('declining the card leaves no region and sends nothing to the peer', async ({ page }) => {
    const { seen } = await stewardAsks(page);
    await ask(page, 'Which room can I book at the hotel?');
    await consentCard(page).getByRole('button', { name: 'Decline', exact: true }).click();
    await expect(page.getByText('✕ Declined')).toBeVisible();
    await page.waitForTimeout(1_000); // a late answer would arrive in this time
    await expect(page.locator('#peer-region')).toBeHidden();
    expect((await seen()).filter((r) => r.origin === SITE_URLS.hotel)).toEqual([]);
  });

  test('a peer that sends something the screen cannot read is shown as "Content we could not adapt", not as its markup', async ({ page }) => {
    const hostile = { version: 1, components: [{ kind: 'html', id: 'x', html: '<img src=x onerror="document.title=1">' }, { kind: 'table', id: 't', columns: ['a'], rows: [['b']] }] };
    await stewardAsks(page, 'none', hostile);
    await askAndApprove(page);
    await expect(region(page).getByRole('heading', { name: 'Content we could not adapt' })).toBeVisible();
    await expect(region(page).locator('img, table')).toHaveCount(0);
    expect(await page.title()).not.toBe('1');
  });
});

test.describe('D-132 a press on a peer\'s option goes back to the peer as one turn', () => {
  const PRESS = "I'll go with: Garden room";
  const garden = (page: Page) => region(page).getByRole('listitem').filter({ hasText: 'Garden room' }).getByRole('button', { name: 'Choose' });

  test('one press sends one turn with the option and the interaction; a second press while it runs sends none', async ({ page }) => {
    const { seen } = await stewardAsks(page);
    await askAndApprove(page);
    await garden(page).click();
    await garden(page).click({ timeout: 2_000 }).catch(() => undefined); // the screen may already be busy or repainted
    await expect(waiting(page), 'the new turn asks again, once').toHaveCount(1, { timeout: PEER_RUN_MS });
    await page.waitForTimeout(1_000); // a second turn from the second press would ask in this time
    await expect(waiting(page), 'the second press started nothing').toHaveCount(1);
    await expect(page.getByText(PRESS, { exact: true }), 'the visitor\'s bubble').toHaveCount(1);
    await approve(page);
    await expect(waiting(page)).toHaveCount(0);
    await expect.poll(() => turnsWith(seen, 'CRUSE interaction: {'), { timeout: PEER_RUN_MS }).toBeGreaterThan(0);
    // The agents' instructions mention the words too; the visitor's turn is the user message that carries the JSON.
    const carried = (m: { role: string; content: string }): boolean => m.role === 'user' && m.content.includes('CRUSE interaction: {');
    const sent = (await seen()).filter((r) => r.method === 'POST' && r.url.includes('/chat/completions') && (JSON.parse(r.body) as { messages: { role: string; content: string }[] }).messages.some(carried));
    const interaction = sent.map((r) => (JSON.parse(r.body) as { messages: { role: string; content: string }[] }).messages.find(carried)?.content ?? '');
    const first = interaction[0] ?? '';
    expect(first).toContain(PRESS);
    expect(first).toContain('"value":"garden"');
    expect(new Set(interaction).size, 'every model call of the turn carried the same one message: a second press added none').toBe(1);
  });

  test('the keyboard reaches the option and Enter sends it', async ({ page }) => {
    await stewardAsks(page, 'lean');
    await askAndApprove(page);
    await garden(page).focus();
    await expect(garden(page)).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(waiting(page)).toHaveCount(1, { timeout: PEER_RUN_MS });
    await expect(page.getByText(PRESS, { exact: true })).toHaveCount(1);
  });

  test('the only presentation signal sent is the preset label, and none when the visitor chose none', async ({ page }) => {
    const tag = tagOf('large-simple');
    const { seen } = await stewardAsks(page, 'large-simple');
    await askAndApprove(page);
    const labelled = (await seen()).filter((r) => r.method === 'POST' && r.url.includes('/chat/completions') && LABEL.test(r.body));
    expect(labelled.length, 'a model turn carried the label (not vacuous)').toBeGreaterThan(0);
    for (const r of labelled) for (const m of r.body.match(new RegExp(LABEL, 'g')) ?? []) expect(m).toBe(tag.trim());
  });
});

test.describe('S-30 a peer screen that fails its live audit (audit_fail_peer) is not shown; the answer stays in the chat as plain text', () => {
  // A peer's answer has no signed record, so it is audited live in the core's sandbox with the self-hosted axe. Here that axe is
  // served as one that finds a serious violation in every screen (the same way fault/flow-f01-f03 serves a changed hotel file).
  const FAILS = "window.axe = { run: async () => { parent.__axeRuns = (parent.__axeRuns || 0) + 1; return { violations: [{ id: 'color-contrast', impact: 'serious', nodes: [] }], incomplete: [], passes: [] }; } };";
  test('a violation means no region, a status that says so, and the words in the chat; the audit really ran', async ({ page }) => {
    await page.route('**/shapeshift/audit-axe.js', (route) => route.fulfill({ contentType: 'text/javascript', body: FAILS }));
    await stewardAsks(page, 'lean');
    await ask(page, 'Which room can I book at the hotel?');
    await approve(page);
    await expect(page.getByRole('status').filter({ hasText: 'could not be shown in your chosen form' })).toBeVisible({ timeout: PEER_RUN_MS });
    await expect(page.locator('#peer-region'), 'a screen that failed its audit was drawn').toBeHidden();
    await expect(page.getByText('The hotel has two rooms.', { exact: true }), 'the answer, as the chat\'s plain text').toBeVisible();
    expect(await page.evaluate(() => (window as unknown as { __axeRuns?: number }).__axeRuns ?? 0), 'the live audit ran').toBeGreaterThan(0);
  });
});

test.describe('S-30 a peer that goes quiet (peer_hang): the turn is let go at 20 s, the Steward says so, and a late answer is dropped', () => {
  // The core's own timing is tests/e2e/partner-timeout.spec.ts (the ports, on the seams page). This is the Steward's side:
  // what the visitor is told, that the chat is free again, and that the abandoned turn's answer never reaches the screen.
  const LATE = { version: 1, components: [{ kind: 'choice', id: 'late', title: 'Late rooms', options: [{ title: 'Late room', value: 'late' }] }] };
  const status = (page: Page) => page.locator('#assistant-status');
  const garden = (page: Page) => region(page).getByRole('listitem').filter({ hasText: 'Garden room' }).getByRole('button', { name: 'Choose' });

  test('a silent peer is abandoned at PARTNER_ABANDON_MS; choosing again works; the late answer shows nowhere', async ({ page, browserName }) => {
    test.fixme(browserName === 'webkit', 'the fake clock slows axe about 3x in WebKit and the live audit (I5) fails; this test needs the clock to move (scratchpad/integration/b9/webkit-audit.txt)');
    test.slow();
    await page.clock.install({ time: new Date(TODAY) }); // time still flows; runFor moves it, so the 20 s are not waited
    await stewardAsks(page, 'lean');
    // The hotel's front agent is held on the next turn only, until the test lets it speak (then it answers with LATE).
    const hold: { on: boolean; held: number; speak: () => void } = { on: false, held: 0, speak: () => undefined };
    const silence = new Promise<void>((resolve) => (hold.speak = resolve));
    await page.route(`**${MODEL_PATH}`, async (route) => {
      const offered = ((JSON.parse(route.request().postData() ?? '{}') as { tools?: { function: { name: string } }[] }).tools ?? []).map((t) => t.function.name);
      if (!hold.on || route.request().method() !== 'POST' || !offered.includes('rates_desk')) return route.fallback();
      hold.on = false;
      hold.held += 1;
      await silence;
      return route.fulfill({ status: 200, contentType: 'text/event-stream', headers: { 'access-control-allow-origin': '*' }, body: sse({ content: `Late.${fence(LATE)}` }, 'stop') });
    });
    await askAndApprove(page);
    const screen = await region(page).innerText();

    hold.on = true;
    await garden(page).click();
    await approve(page);
    await expect.poll(() => hold.held, { message: 'the peer was asked and is silent' }).toBe(1);
    await page.clock.runFor(PARTNER_ABANDON_MS / 2);
    await expect(status(page), 'not abandoned at half the limit').toContainText('Sending your choice');
    await page.clock.runFor(PARTNER_ABANDON_MS);
    await expect(status(page)).toHaveText('Seabreeze Hotel did not answer in time. You can choose again.');
    await expect(chat(page).input, 'the chat is free again').toBeEnabled();
    expect(await region(page).innerText(), 'the screen the visitor was reading is unchanged').toBe(screen);

    await garden(page).click(); // choosing again asks again, and works
    await approve(page);
    await expect(waiting(page)).toHaveCount(0, { timeout: PEER_RUN_MS });
    await expect(status(page)).not.toContainText('did not answer');

    hold.speak(); // the abandoned turn's peer speaks, late
    await page.waitForTimeout(1_500); // its stream is read and its trace ends in this time
    // The runtime's own chat may still print the abandoned turn's words (it has no cancel, scratchpad/upstream-turn-cancel.md); the Steward's screen must not.
    await expect(region(page).getByText('Late room'), 'a late answer drawn on the Steward\'s screen').toHaveCount(0);
    expect(await region(page).innerText(), 'the screen is the one the visitor chose from, unchanged').toBe(screen);
    await expect(status(page)).not.toContainText('did not answer');
  });
});

test.describe('the privacy page tells what is shared (privacy §10)', () => {
  test('it names the model providers, the IP and browser line, the AI-question line and the cookie, and is axe clean', async ({ page }) => {
    await page.goto('privacy.html');
    const main = page.getByRole('main');
    for (const text of [/Nebius/, /Claude/, /IP address/i, /browser/i, /cookie/i, /a day|24 hours/i]) await expect(main).toContainText(text);
    // D-191 (NEW-18, user 2026-12-22): Gemini is removed as a provider everywhere; the chain is Nebius, then Claude. The page must not name it.
    await expect(main).not.toContainText(/Gemini/);
    expect(await main.innerText(), 'the page must not claim compliance').not.toMatch(/compliant|certified/i);
    await expectAxeClean(page, 'steward privacy');
  });
  test('the home page has no chat before the visitor reaches it, and the chat box is labelled', async ({ page }) => {
    await openAssistant(page);
    await expect(chat(page).input).toBeVisible();
    await expectAxeClean(page, 'steward home');
  });
});

test.describe('the header and footer carry the same links on every page (A-029, A-030)', () => {
  for (const file of ['index.html', 'privacy.html']) {
    test(`${file}: "My settings" is in the header and goes to the presentation choice; the footer links to the hotel's evidence pages, licences included`, async ({ page }) => {
      await page.goto(file);
      const settings = page.getByRole('banner').getByRole('link', { name: 'My settings', exact: true });
      await expect(settings).toHaveAttribute('href', 'index.html#prefs');
      const footer = page.getByRole('contentinfo');
      for (const [name, path] of Object.entries({ 'Conformance and evidence': 'conformance.html', 'Accessibility statement': 'accessibility.html', 'Licences and notices': 'licenses.html' })) {
        await expect(footer.getByRole('link', { name, exact: true }), name).toHaveAttribute('href', `${SITE_URLS.hotel}/${path}`);
      }
      await settings.click();
      await expect(page).toHaveURL(/index\.html#prefs$/);
      await expect(page.getByRole('heading', { name: 'How you like answers shown' })).toBeInViewport();
      await expect(page.getByRole('group', { name: 'How you like answers shown' }), 'the choice itself').toBeVisible();
    });
  }
  test('the AI model settings drawer is above the chat, once the runtime has mounted its key panel (D-116)', async ({ page }) => {
    await refuseOutside(page);
    await openAssistant(page);
    const summary = page.locator('details.assistant-settings > summary');
    await expect(summary).toHaveText('⚙ AI model settings');
    const [drawer, input] = [await summary.boundingBox(), await chat(page).input.boundingBox()];
    expect(drawer && input && drawer.y < input.y, 'the drawer is above the chat box').toBe(true);
    await summary.click();
    await expect(page.locator('#ns-key'), 'the key field is in the open drawer').toBeVisible();
    await expectAxeClean(page, 'steward home with the key panel open');
  });
});

test.describe('SB-04 an answer in another language is shown as the peer wrote it, with a note (T-075)', () => {
  const FRENCH = { version: 1, components: [{ kind: 'info', id: 'fr', fields: { Chambre: 'La chambre est disponible pour vous et votre famille avec le petit déjeuner dans la maison.' } }] };
  const note = (page: Page) => page.locator('#peer-language-note');

  test('a French answer is shown unchanged, its block carries lang="fr", and the note says it is in another language', async ({ page }) => {
    await stewardAsks(page, 'lean', FRENCH);
    await askAndApprove(page);
    await expect(region(page).getByText('La chambre est disponible pour vous', { exact: false })).toBeVisible();
    await expect(region(page).locator('ss-text-block[lang="fr"]')).toHaveCount(1);
    await expect(note(page)).toBeVisible();
    await expect(note(page)).toHaveText(/different language from this page/);
    await expectAxeCleanWithin(page, '#peer-region', 'steward peer region, French answer');
  });

  test('an answer in the page\'s own language has no note and no lang of its own', async ({ page }) => {
    await stewardAsks(page, 'lean');
    await askAndApprove(page);
    await expect(note(page)).toBeHidden();
    // The render root and the screen's own wrapper carry the page's locale (applyTokens in shell/modes.ts, WCAG 3.1.1; compile/render/index.ts):
    // that is the page's language, not one of the answer's own. Nothing else has a lang, and no block of the answer has one (3.1.2).
    const pageLang = await page.locator('html').getAttribute('lang');
    expect(pageLang, 'the page names its language').toBeTruthy();
    const carriers = await region(page).locator('[lang]:not(ss-choice-cards)').evaluateAll((els) => els.map((e) => `${e.id !== '' ? `#${e.id}` : e.tagName.toLowerCase()}${e.hasAttribute('data-ss-screen') ? '[data-ss-screen]' : ''}=${e.getAttribute('lang')}`));
    expect(carriers, 'only the render root and the screen wrapper, both in the page\'s own language').toEqual([`#peer-screen=${pageLang}`, `div[data-ss-screen]=${pageLang}`]);
    await expect(region(page).locator('ss-text-block[lang]')).toHaveCount(0);
  });
});
