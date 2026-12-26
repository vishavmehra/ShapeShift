/**
 * The Concierge output path in a real browser, with a fake turn (fixture/entry.ts). Contract: flow.md S-20 and §14,
 * accessibility.md §5.10 (ss-log) and §5.11 (status), prompts §3, security TB-1.
 * Proves, in three engines:
 *   - axe finds nothing (violations and incomplete both empty) in every mode and theme, OS dark and forced colours;
 *   - sentences stream one at a time, the first before the turn ends, each at least the gap after the last;
 *   - a sentence with a number, a date, a name or a locked term the data does not hold never reaches the page
 *     (the text is not in the DOM at all), and nor does markup from the model or from the visitor;
 *   - at most 5 sentences show, the rest sit in a counted disclosure;
 *   - a suggestion is a button only for an allowed id with a copy key, and pressing it only reports the choice;
 *   - the busy state on send, "still thinking" only when the turn port says slow (onSlow), failure notices, a question
 *     sent behind another one, and the unavailable tier asking no model;
 *   - a log addition or a status notice never lands on a screen change (focus on the h1), and is not lost;
 *   - the page has two live regions at most; the keyboard path; reflow at 320 px; nothing leaves the page.
 * What a screen reader says is not proven here (VERIFY IN SCREEN READER markers in ss-log.ts).
 */
import { expect, test } from '@playwright/test';
import type { Locator, Page, TestInfo } from '@playwright/test';
import type { MountOptions } from './fixture/entry';

const MODES = ['lean', 'large-simple', 'one-step'] as const;
type Mode = (typeof MODES)[number];
const THEMES = ['light', 'dark', 'high-contrast'] as const;
type Theme = (typeof THEMES)[number];

/** config-and-thresholds.md §10B ANNOUNCE_MIN_GAP_MS and the Concierge limits (CONCIERGE_*): test oracles. */
const GAP_MS = 250;
const MAX_SENTENCES = 5;
const QUESTION_MAX = 500;
/** A smaller pacing gap for the specs that are about something else, so a long answer does not slow them down. */
const FAST: MountOptions = { gapMs: 30 };
const LIVE = '[role="status"], [role="log"], [role="alert"], [aria-live]';
const COULD_NOT_SAY = "I couldn't say that clearly.";

/** The Garden room as the fixture's data gives it: 4500 a night, check-in 2027-03-14, step-free, free cancellation. */
const OK = {
  price: 'The Garden room costs ₹4,500 per night.',
  step: 'It has a step-free entrance.',
  checkIn: 'Check-in is on 14 March 2027.',
};
const BAD = {
  number: 'The Garden room costs ₹4,600 per night.',
  words: 'It has three beds.',
  term: 'This rate is Non-refundable.',
  name: 'The Harbour suite has a sea view.',
  date: 'Check-in is on 15 March 2027.',
};

const url = (testInfo: TestInfo): string => {
  const dir = testInfo.project.testDir.replaceAll('\\', '/');
  return encodeURI(`file://${dir.startsWith('/') ? '' : '/'}${dir}/fixture/index.html`);
};

interface OpenOptions {
  readonly mode?: Mode;
  readonly theme?: Theme;
  readonly mount?: MountOptions;
  readonly viewport?: { readonly width: number; readonly height: number };
}

async function open(page: Page, testInfo: TestInfo, o: OpenOptions = {}): Promise<void> {
  if (o.viewport !== undefined) await page.setViewportSize(o.viewport);
  await page.goto(url(testInfo));
  await page.evaluate(
    ({ mode, theme, mount }) => {
      const root = document.documentElement;
      root.setAttribute('data-ss-mode', mode);
      if (theme !== null) root.setAttribute('data-ss-theme', theme);
      window.ssConcierge.mount(mount);
    },
    { mode: o.mode ?? 'lean', theme: o.theme ?? null, mount: o.mount ?? {} },
  );
  // Two frames: the log and the status hold their first additions until the browser has seen them in the tree (D-53).
  await page.evaluate(() => new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))));
}

/** Text arriving on the fake turn's stream, in order. */
const deltas = (page: Page, ...texts: string[]): Promise<void> =>
  page.evaluate((all) => all.forEach((t) => window.ssConcierge.delta(t)), texts);

const log = (page: Page): Locator => page.getByRole('log');
const article = (page: Page): Locator => log(page).getByRole('article');
const notice = (page: Page): Locator => page.locator('[data-ss-notice]');
const statusRegion = (page: Page): Locator => page.locator('ss-status').getByRole('status');
const added = (page: Page) => page.evaluate(() => window.ssConcierge.added);
const turns = (page: Page) => page.evaluate(() => window.ssConcierge.turns);
const pageText = (page: Page): Promise<string> => page.evaluate(() => document.documentElement.textContent ?? '');

/** The whole story an answer can tell: shown sentences, a failed one, a suggestion, then the end. */
async function richAnswer(page: Page): Promise<void> {
  await page.evaluate(
    ({ ok, bad }) => {
      const c = window.ssConcierge;
      c.say('What is the Garden room like?');
      c.delta(`${ok.price} `);
      c.delta(`${ok.step} `);
      c.delta(`${bad.number}\n`);
      c.delta('SUGGEST: review\n');
      c.finish('completed');
    },
    { ok: OK, bad: BAD },
  );
  await expect(page.getByRole('button', { name: 'Review your booking' })).toBeVisible();
}

async function expectAxeClean(page: Page): Promise<void> {
  const result = await page.evaluate(() => window.ssConcierge.runAxe());
  expect({ violations: result.violations, incomplete: result.incomplete }).toEqual({ violations: [], incomplete: [] });
}

// ---------------------------------------------------------------------------------------------------------------------
// axe: every mode x theme, OS dark, forced colours, with the full answer on the page; reflow at 320 px.
const WITH_SUGGEST: MountOptions = { ...FAST, suggest: ['review'] };
for (const mode of MODES) {
  for (const theme of THEMES) {
    test(`axe: 0 violations, 0 incomplete, full answer (${mode}, ${theme})`, async ({ page }, testInfo) => {
      await open(page, testInfo, { mode, theme, mount: WITH_SUGGEST });
      await richAnswer(page);
      await expectAxeClean(page);
    });
  }
  test(`axe: OS dark preference without explicit theme (${mode})`, async ({ page }, testInfo) => {
    await page.emulateMedia({ colorScheme: 'dark' });
    await open(page, testInfo, { mode, mount: WITH_SUGGEST });
    await richAnswer(page);
    await expectAxeClean(page);
  });
  test(`axe: forced colours (${mode})`, async ({ page }, testInfo) => {
    await page.emulateMedia({ forcedColors: 'active' });
    await open(page, testInfo, { mode, mount: WITH_SUGGEST });
    await richAnswer(page);
    await expectAxeClean(page);
  });
  test(`axe: nothing asked yet, and unavailable (${mode})`, async ({ page }, testInfo) => {
    await open(page, testInfo, { mode, theme: 'light', mount: FAST });
    await expectAxeClean(page);
    await page.evaluate(() => window.ssConcierge.setUnavailable(true));
    await expect(notice(page)).toHaveText('Questions are unavailable right now. You can still book.');
    await expectAxeClean(page);
  });
  test(`reflow at 320 px and text spacing (${mode})`, async ({ page }, testInfo) => {
    await open(page, testInfo, { mode, theme: 'light', mount: WITH_SUGGEST, viewport: { width: 320, height: 640 } });
    await richAnswer(page);
    const measure = (): Promise<{ sideways: boolean; overflowing: string[] }> =>
      page.evaluate(() => {
        const doc = document.documentElement;
        const overflowing = [...document.querySelectorAll('main *')]
          .filter((el) => el.scrollHeight > el.clientHeight + 1 || el.scrollWidth > el.clientWidth + 1)
          .map((el) => el.tagName.toLowerCase());
        return { sideways: doc.scrollWidth > doc.clientWidth, overflowing };
      });
    expect(await measure()).toEqual({ sideways: false, overflowing: [] });
    await page.addStyleTag({
      content: '* { line-height: 1.5 !important; letter-spacing: 0.12em !important; word-spacing: 0.16em !important; } p { margin-block-end: 2em !important; }',
    });
    expect(await measure()).toEqual({ sideways: false, overflowing: [] });
  });
}

// ---------------------------------------------------------------------------------------------------------------------
test('accessibility tree: heading, field, button, a log of articles with the question as heading', async ({ page }, testInfo) => {
  await open(page, testInfo, { mode: 'lean', theme: 'light', mount: WITH_SUGGEST });
  await richAnswer(page);
  // VERIFY IN PLAYWRIGHT: toMatchAriaSnapshot (>= 1.49) matches these roles and names.
  await expect(page.locator('[data-ss-concierge]')).toMatchAriaSnapshot(`
    - heading "Questions" [level=2]
    - textbox "Ask a question"
    - button "Ask"
    - heading "Answers" [level=2]
    - log "Answers":
      - article "What is the Garden room like?":
        - heading "What is the Garden room like?" [level=3]
        - paragraph: ${OK.price}
        - paragraph: ${OK.step}
        - paragraph: ${COULD_NOT_SAY}
        - button "Review your booking"
  `);
});

test('live regions: the page status and the log, no more; the log is empty until something is asked', async ({ page }, testInfo) => {
  await open(page, testInfo, { mount: FAST });
  expect(await page.locator(LIVE).count()).toBe(2);
  expect(await page.locator('section[role="log"] > *').count()).toBe(0);
  expect(await added(page)).toEqual([]);
  await page.evaluate(() => {
    window.ssConcierge.say('Is it quiet?');
    window.ssConcierge.delta('Yes it is quiet.\n');
    window.ssConcierge.finish('completed');
  });
  await expect(log(page).getByText('Yes it is quiet.')).toBeVisible();
  expect(await page.locator(LIVE).count()).toBe(2);
});

test('live regions: with no page status the notice line is the status, still two in all', async ({ page }, testInfo) => {
  await open(page, testInfo, { mount: { ...FAST, pageStatus: false } });
  await page.evaluate(() => window.ssConcierge.setUnavailable(true));
  await expect(page.getByRole('status')).toHaveText('Questions are unavailable right now. You can still book.');
  expect(await page.locator(LIVE).count()).toBe(2);
});

// ---------------------------------------------------------------------------------------------------------------------
test('streaming: the first sentence is on the page before the turn ends, and each lands one gap after the last', async ({ page }, testInfo) => {
  await open(page, testInfo, { mount: {} }); // the product's own gap
  await page.evaluate(() => window.ssConcierge.say('Tell me about the room.'));
  await deltas(page, `${OK.price} `, `${OK.step} `, 'Check-in is');
  await expect(log(page).getByText(OK.price)).toBeVisible(); // the turn is still running
  await deltas(page, ' on 14 March 2027.');
  await page.evaluate(() => window.ssConcierge.finish('completed'));
  await expect(log(page).getByText(OK.checkIn)).toBeVisible();
  const landed = (await added(page)).filter((a) => a.tag === 'p');
  expect(landed.map((a) => a.text)).toEqual([OK.price, OK.step, OK.checkIn]);
  for (let i = 1; i < landed.length; i += 1) {
    expect((landed[i]?.at ?? 0) - (landed[i - 1]?.at ?? 0)).toBeGreaterThanOrEqual(GAP_MS - 5);
  }
});

test('a sentence is checked whole however the text was cut: a number split across chunks', async ({ page }, testInfo) => {
  await open(page, testInfo, { mount: FAST });
  await page.evaluate(() => window.ssConcierge.say('How much?'));
  await deltas(page, 'The Garden room costs ₹4,', '600 per night. ', 'It has a step-free entrance.');
  await page.evaluate(() => window.ssConcierge.finish('completed'));
  await expect(log(page).getByText(OK.step)).toBeVisible();
  expect(await pageText(page)).not.toContain('4,600');
});

// ---------------------------------------------------------------------------------------------------------------------
test('fidelity: a sentence the data does not back is not in the page at all, and says so once per run', async ({ page }, testInfo) => {
  await open(page, testInfo, { mount: FAST });
  await page.evaluate(
    ({ ok, bad }) => {
      const c = window.ssConcierge;
      c.say('Is it a good deal?');
      c.delta(`${ok.price}\n`);
      for (const text of Object.values(bad)) c.delta(`${text}\n`);
      c.delta(`${ok.step}\n`);
      c.delta(`${bad.number}\n`);
      c.finish('completed');
    },
    { ok: OK, bad: BAD },
  );
  await expect(log(page).getByText(OK.step)).toBeVisible();
  await expect(log(page).getByText(COULD_NOT_SAY)).toHaveCount(2); // one for the run of five, one after a good sentence
  await expect(log(page).getByText(OK.price)).toBeVisible();
  const everything = await pageText(page);
  for (const hostile of ['4,600', 'three beds', 'Non-refundable', 'Harbour', '15 March']) expect(everything).not.toContain(hostile);
});

test('fidelity: what the tools returned is evidence, and nothing else is', async ({ page }, testInfo) => {
  await open(page, testInfo, { mount: { ...FAST, evidence: [] } });
  await page.evaluate(() => {
    const c = window.ssConcierge;
    c.say('What does the Harbour suite cost?');
    c.tool({ room: 'harbour', nightlyRate: 7200 });
    c.delta('The Harbour suite costs ₹7,200 per night.\n');
    c.delta('The Harbour suite costs ₹7,500 per night.\n');
    c.finish('completed');
  });
  await expect(log(page).getByText('The Harbour suite costs ₹7,200 per night.')).toBeVisible();
  await expect(log(page).getByText(COULD_NOT_SAY)).toBeVisible();
  expect(await pageText(page)).not.toContain('7,500');
});

test('fidelity: a sub-agent\'s reply is not evidence, only a website tool\'s result is', async ({ page }, testInfo) => {
  await open(page, testInfo, { mount: { ...FAST, evidence: [] } });
  await page.evaluate(() => {
    const c = window.ssConcierge;
    c.say('What does the Harbour suite cost?');
    c.tool({ room: 'harbour', nightlyRate: 7200 }, 'agent'); // the rates desk said so: model words, a claim to check
    c.delta('The Harbour suite costs ₹7,200 per night.\n');
    c.tool({ room: 'harbour', nightlyRate: 7300 }); // a website tool of the site itself
    c.delta('The Harbour suite costs ₹7,300 per night.\n');
    c.finish('completed');
  });
  await expect(log(page).getByText('The Harbour suite costs ₹7,300 per night.')).toBeVisible();
  await expect(log(page).getByText(COULD_NOT_SAY)).toBeVisible();
  expect(await pageText(page)).not.toContain('7,200');
});

test('fidelity: markup from the model is a failed sentence, markup from the visitor stays text', async ({ page }, testInfo) => {
  await open(page, testInfo, { mount: FAST });
  const question = '<img src=x onerror="window.pwned=1"> is it quiet?';
  await page.evaluate((q) => {
    const c = window.ssConcierge;
    c.say(q);
    c.delta('<b>It is quiet</b> and <a href="https://example.org">see here</a>.\n');
    c.delta('The room is quiet.\n');
    c.finish('completed');
  }, question);
  await expect(log(page).getByText('The room is quiet.')).toBeVisible();
  expect(await page.locator('section[role="log"] :is(img, b, a)').count()).toBe(0);
  await expect(log(page).getByRole('heading', { level: 3 })).toHaveText(question);
  expect(await page.evaluate(() => (window as unknown as { pwned?: number }).pwned)).toBeUndefined();
});

test('speech seam: onSentence gets each sentence that passed, in order, and never a failed one or the question', async ({ page }, testInfo) => {
  await open(page, testInfo, { mount: { ...FAST, speak: true } });
  await page.evaluate(
    ({ ok, bad }) => {
      const c = window.ssConcierge;
      c.say('Is it good?');
      c.delta(`${ok.price}\n`);
      c.delta(`${bad.number}\n`);
      c.delta(`${ok.step}\n`);
      c.finish('completed');
    },
    { ok: OK, bad: BAD },
  );
  await expect(log(page).getByText(OK.step)).toBeVisible();
  expect(await page.evaluate(() => window.ssConcierge.spoken)).toEqual([OK.price, OK.step]);
});

test('speech seam: onAnswerStart is called once per accepted question, before its first sentence, and not for an empty one', async ({ page }, testInfo) => {
  await open(page, testInfo, { mount: { ...FAST, speak: true } });
  await page.evaluate(() => window.ssConcierge.say('   ')); // nothing is asked: nothing starts
  expect(await page.evaluate(() => window.ssConcierge.answerStarts)).toEqual([]);
  await page.evaluate((ok) => {
    const c = window.ssConcierge;
    c.say('Is it step-free?');
    c.delta(`${ok.step}\n`);
    c.finish('completed');
  }, OK);
  await expect(log(page).getByText(OK.step)).toBeVisible();
  await page.evaluate((ok) => {
    const c = window.ssConcierge;
    c.say('And the price?');
    c.delta(`${ok.price}\n`);
    c.finish('completed');
  }, OK);
  await expect(log(page).getByText(OK.price)).toBeVisible();
  const starts = await page.evaluate(() => window.ssConcierge.answerStarts);
  expect(starts.map((s) => s.sentences)).toEqual([0, 1]); // each start came before its own first sentence was spoken
  expect(await page.evaluate(() => window.ssConcierge.spoken)).toEqual([OK.step, OK.price]);
});

test('the data link is shown once, only to this site', async ({ page }, testInfo) => {
  await open(page, testInfo, { mount: { ...FAST, dataLink: 'same' } });
  await page.evaluate(
    ({ bad, ok }) => {
      const c = window.ssConcierge;
      c.say('Is it cheap?');
      c.delta(`${bad.number}\n`);
      c.delta(`${ok.step}\n`);
      c.delta(`${bad.words}\n`);
      c.finish('completed');
    },
    { bad: BAD, ok: OK },
  );
  await expect(log(page).getByText(OK.step)).toBeVisible();
  await expect(log(page).getByRole('link', { name: "The hotel's own room information" })).toHaveCount(1);
  await expect(log(page).getByText(COULD_NOT_SAY)).toHaveCount(2);

  const other = await page.context().newPage();
  await open(other, testInfo, { mount: { ...FAST, dataLink: 'other' } });
  await other.evaluate(
    ({ bad }) => {
      window.ssConcierge.say('Is it cheap?');
      window.ssConcierge.delta(`${bad.number}\n`);
      window.ssConcierge.finish('completed');
    },
    { bad: BAD },
  );
  await expect(other.getByRole('log').getByText(COULD_NOT_SAY)).toBeVisible();
  await expect(other.getByRole('log').getByRole('link')).toHaveCount(0);
});

// ---------------------------------------------------------------------------------------------------------------------
test('cap: five sentences in the answer, the rest in a counted disclosure', async ({ page }, testInfo) => {
  await open(page, testInfo, { mount: FAST });
  const sentences = [
    'The room is quiet.',
    'The bed is large.',
    'The bathroom is step-free.',
    'The desk is by the window.',
    'The lamp is bright.',
    'The chair is soft.',
    'The floor is wooden.',
  ];
  await page.evaluate((all) => {
    const c = window.ssConcierge;
    c.say('Describe the room.');
    for (const s of all) c.delta(`${s}\n`);
    c.finish('completed');
  }, sentences);
  const more = page.locator('ss-more-details');
  await expect(more).toBeVisible();
  await expect(more.locator('summary')).toHaveText('More of the answer (2)');
  expect(await article(page).locator(':scope > p').count()).toBe(MAX_SENTENCES);
  expect(await more.locator('p').allTextContents()).toEqual(sentences.slice(MAX_SENTENCES));
  await expect(more.getByText('The chair is soft.')).toBeHidden(); // collapsed until asked for
  await more.locator('summary').click();
  await expect(more.getByText('The chair is soft.')).toBeVisible();
});

// ---------------------------------------------------------------------------------------------------------------------
test('suggestions: a button only for an allowed id that has a copy key; pressing it reports the choice and nothing else', async ({ page }, testInfo) => {
  await open(page, testInfo, { mount: { ...FAST, suggest: ['review', 'nokey'] } });
  await page.evaluate(() => {
    const c = window.ssConcierge;
    c.say('I am ready.');
    c.delta('Good, you can review it now.\n');
    c.delta('SUGGEST: review\n');
    c.finish('completed');
  });
  const button = page.getByRole('button', { name: 'Review your booking' });
  await expect(button).toBeVisible();
  expect(await page.evaluate(() => window.ssConcierge.proposed)).toEqual([{ id: 'review', gen: 7 }]); // the flow's generation (FlowState.gen) when the turn started
  expect(await page.evaluate(() => window.ssConcierge.accepted)).toEqual([]); // shown is not accepted
  await button.click();
  expect(await page.evaluate(() => window.ssConcierge.accepted)).toEqual(['review']);
});

test('suggestions: an id outside the allowlist, or without a copy key, shows nothing', async ({ page }, testInfo) => {
  await open(page, testInfo, { mount: { ...FAST, suggest: ['review', 'nokey'] } });
  await page.evaluate(() => {
    const c = window.ssConcierge;
    c.say('What next?');
    c.delta('Here is what I can say.\n');
    c.delta('SUGGEST: rooms\n'); // has a copy key, not on the allowlist
    c.finish('completed');
  });
  await expect(log(page).getByText('Here is what I can say.')).toBeVisible();
  await page.evaluate(() => {
    const c = window.ssConcierge;
    c.say('And then?');
    c.delta('Here is more.\n');
    c.delta('SUGGEST: nokey\n'); // on the allowlist, no copy key to label it
    c.finish('completed');
  });
  await expect(log(page).getByText('Here is more.')).toBeVisible();
  expect(await log(page).getByRole('button').count()).toBe(0);
  expect(await page.evaluate(() => window.ssConcierge.proposed)).toEqual([]);
});

// ---------------------------------------------------------------------------------------------------------------------
test('waiting: the busy state shows on send, "still thinking" only when the port says slow, both gone when the first sentence lands', async ({ page }, testInfo) => {
  await open(page, testInfo, { mount: FAST });
  const sentAt = await page.evaluate(() => {
    const at = performance.now();
    window.ssConcierge.say('Is breakfast included?');
    return at;
  });
  await expect(notice(page)).toHaveText('Working on it'); // at once: no threshold, only the log's pacing gap behind the heading
  await expect(statusRegion(page)).toHaveText('Working on it');
  const first = await page.evaluate(() => ({ status: window.ssConcierge.status, at: window.ssConcierge.statusAt }));
  expect(first.status).toEqual(['Working on it']);
  expect((first.at[0] ?? Number.POSITIVE_INFINITY) - sentAt).toBeLessThan(2_000); // shown with no call to slow(), so no timer: a loaded engine can be slow, TURN_SLOW_MS is 6 s
  await page.waitForTimeout(700); // no timer of the Concierge's own turns this into "still thinking"
  expect(await page.evaluate(() => window.ssConcierge.status)).toEqual(['Working on it']);
  await page.evaluate(() => window.ssConcierge.slow()); // the turn port: no first output after TURN_SLOW_MS
  await expect(notice(page)).toHaveText('Still thinking. One moment.');
  await expect(statusRegion(page)).toHaveText('Still thinking. One moment.');
  await deltas(page, 'It is not included. ', 'Breakfast is extra.');
  await expect(notice(page)).toHaveText('');
  await expect(statusRegion(page)).toHaveText('');
  await page.evaluate(() => window.ssConcierge.finish('completed'));
  await expect(log(page).getByText('Breakfast is extra.')).toBeVisible();
  // No "still working" notice exists in the Concierge any more (that is commit progress).
  expect(await page.evaluate(() => window.ssConcierge.status.filter((s) => s !== null && s.includes('Still working')))).toEqual([]);
});

test('waiting: a fast answer shows no notice, and a slow call that comes after the turn ended does nothing', async ({ page }, testInfo) => {
  await open(page, testInfo, { mount: FAST });
  await page.evaluate(() => {
    const c = window.ssConcierge;
    c.say('Quick one?');
    c.delta('Yes it is step-free.\n');
    c.finish('completed');
  });
  await expect(log(page).getByText('Yes it is step-free.')).toBeVisible();
  await page.evaluate(() => window.ssConcierge.slow()); // the port would not call it; nothing may show if it did
  await page.waitForTimeout(150);
  expect(await page.evaluate(() => window.ssConcierge.status.filter((s) => s !== null))).toEqual([]);
});

test('a question sent behind another waits its turn: both are answered in order, in their own article, and the page stays busy until the last', async ({ page }, testInfo) => {
  await open(page, testInfo, { mount: FAST });
  await page.evaluate(() => {
    window.ssConcierge.say('Is breakfast included?');
    window.ssConcierge.say('Is the lift near?'); // the port queues it: the first is still running
  });
  expect((await turns(page)).map((t) => t.text)).toEqual(['Is breakfast included?', 'Is the lift near?']);
  await expect(notice(page)).toHaveText('Working on it');
  await page.evaluate(() => {
    const c = window.ssConcierge;
    c.delta('Breakfast is extra.\n');
    c.finish('completed'); // the first ends; the second starts
  });
  await expect(article(page).nth(0).getByText('Breakfast is extra.')).toBeVisible();
  await expect(notice(page)).toHaveText('Working on it'); // the second is still waiting
  await page.evaluate(() => {
    const c = window.ssConcierge;
    c.delta('The lift is next to room one.\n');
    c.finish('completed');
  });
  await expect(article(page).nth(1).getByText('The lift is next to room one.')).toBeVisible();
  await expect(notice(page)).toHaveText('');
  await expect(statusRegion(page)).toHaveText('');
  expect(await article(page).nth(0).getByText('The lift is next to room one.').count()).toBe(0);
});

test('the page stays operable while a turn is pending: the field and the page taps work, nothing is disabled or modal', async ({ page }, testInfo) => {
  await open(page, testInfo, { mount: FAST });
  await page.evaluate(() => {
    const tap = document.createElement('button');
    tap.id = 'page-tap';
    tap.type = 'button';
    tap.textContent = 'Choose this room';
    tap.addEventListener('click', () => tap.setAttribute('data-taps', String(Number(tap.getAttribute('data-taps') ?? '0') + 1)));
    document.querySelector('main')?.append(tap);
    window.ssConcierge.say('Is breakfast included?');
  });
  await expect(notice(page)).toHaveText('Working on it');
  const tap = page.getByRole('button', { name: 'Choose this room' });
  await tap.click();
  await tap.click();
  await expect(tap).toHaveAttribute('data-taps', '2'); // the page does not wait for the turn
  expect(await turns(page)).toHaveLength(1); // a tap asked the model nothing
  const field = page.getByRole('textbox', { name: 'Ask a question' });
  await expect(field).toBeEnabled();
  await expect(field).toBeEditable();
  expect(await page.locator('[aria-modal="true"], dialog[open], [inert], [aria-busy="true"], [disabled]').count()).toBe(0);
  await expect(notice(page)).toHaveText('Working on it'); // the taps did not end the wait
  await page.evaluate(() => {
    window.ssConcierge.delta('Breakfast is extra.\n');
    window.ssConcierge.finish('completed');
  });
  await expect(log(page).getByText('Breakfast is extra.')).toBeVisible();
});

test('focus stays on the field while the answer streams in, and the answer is a polite log, never assertive', async ({ page }, testInfo) => {
  await open(page, testInfo, { mount: FAST });
  const field = page.getByRole('textbox', { name: 'Ask a question' });
  await field.focus();
  await page.keyboard.type('Tell me about the room.');
  await page.keyboard.press('Enter');
  await expect(field).toBeFocused();
  await page.evaluate(() => {
    const moves: string[] = [];
    document.addEventListener('focusin', (e) => moves.push(`in:${(e.target as HTMLElement).tagName}`));
    document.addEventListener('focusout', (e) => moves.push(`out:${(e.target as HTMLElement).tagName}`));
    (window as unknown as { moves: string[] }).moves = moves;
  });
  await page.evaluate((ok) => {
    const c = window.ssConcierge;
    c.slow();
    c.delta(`${ok.price}\n`);
    c.delta(`${ok.step}\n`);
    c.delta('SUGGEST: review\n');
    c.finish('completed');
  }, OK);
  await expect(log(page).getByText(OK.step)).toBeVisible();
  await expect(field).toBeFocused();
  expect(await page.evaluate(() => (window as unknown as { moves: string[] }).moves)).toEqual([]);
  const region = log(page);
  expect(await region.getAttribute('aria-live')).toBeNull(); // role="log" is polite by itself
  expect(await region.getAttribute('aria-atomic')).not.toBe('true');
  expect(await page.locator('[role="alert"], [aria-live="assertive"]').count()).toBe(0);
});

test('failure: busy when the provider says HTTP 429, unavailable for anything else, no answer when it is empty', async ({ page }, testInfo) => {
  await open(page, testInfo, { mount: FAST });
  await page.evaluate(() => {
    const c = window.ssConcierge;
    c.say('First?');
    c.error('turn.failed', 'The AI provider answered with an error (HTTP 429).');
    c.finish('failed');
  });
  await expect(log(page).getByText('Questions are busy right now. You can keep booking.')).toBeVisible();
  await page.evaluate(() => {
    const c = window.ssConcierge;
    c.say('Second?');
    c.error('turn.failed', 'Failed to fetch');
    c.finish('failed');
  });
  await expect(log(page).getByText('Questions are unavailable right now. You can still book.')).toBeVisible();
  await page.evaluate(() => {
    window.ssConcierge.say('Third?');
    window.ssConcierge.finish('abandoned');
  });
  await expect(log(page).getByText('Questions are unavailable right now. You can still book.')).toHaveCount(2);
  await page.evaluate(() => {
    window.ssConcierge.say('Fourth?');
    window.ssConcierge.finish('completed');
  });
  await expect(log(page).getByText("I don't have an answer for that.")).toBeVisible();
  expect(await article(page).count()).toBe(4);
});

test('Esc in the panel lets the running turn go: a visitor stop, no "unavailable" notice, and what was said stays', async ({ page }, testInfo) => {
  await open(page, testInfo, { mount: { ...FAST, stop: true } });
  await page.evaluate((first) => {
    const c = window.ssConcierge;
    c.say('What is the Garden room like?');
    c.delta(`${first}\n`); // a whole line is a finished sentence; a trailing space alone waits for the next sentence to start (sentences.ts)
  }, OK.price);
  await expect(log(page).getByText(OK.price)).toBeVisible();
  await page.getByRole('textbox', { name: 'Ask a question' }).press('Escape');
  await expect.poll(() => page.evaluate(() => window.ssConcierge.abandoned)).toEqual(['user']);
  expect(await page.evaluate(() => window.ssConcierge.stops)).toEqual([true]);
  await expect(log(page).getByText('Questions are unavailable right now. You can still book.')).toHaveCount(0);
  await expect(log(page).getByText(OK.price)).toBeVisible();
});

test('Esc with no question running does nothing; a turn the port let go is a timeout, not a stop', async ({ page }, testInfo) => {
  await open(page, testInfo, { mount: { ...FAST, stop: true } });
  await page.getByRole('textbox', { name: 'Ask a question' }).press('Escape');
  expect(await page.evaluate(() => window.ssConcierge.stops)).toEqual([]); // nothing was running: the port is not asked
  await page.evaluate(() => {
    window.ssConcierge.say('Is it quiet?');
    window.ssConcierge.finish('abandoned'); // the port's silence timer, not the visitor
  });
  await expect(log(page).getByText('Questions are unavailable right now. You can still book.')).toBeVisible();
  expect(await page.evaluate(() => window.ssConcierge.abandoned)).toEqual(['timeout']);
  await page.getByRole('textbox', { name: 'Ask a question' }).press('Escape'); // the turn is over: still nothing to stop
  expect(await page.evaluate(() => window.ssConcierge.stops)).toEqual([]);
});

test('tier T-no-models: unavailable says so at once, asks no model, and clears when it is back', async ({ page }, testInfo) => {
  await open(page, testInfo, { mount: FAST });
  await page.evaluate(() => window.ssConcierge.setUnavailable(true));
  await expect(statusRegion(page)).toHaveText('Questions are unavailable right now. You can still book.');
  await page.evaluate(() => window.ssConcierge.say('Is it quiet?'));
  await expect(log(page).getByText('Questions are unavailable right now. You can still book.')).toBeVisible();
  expect(await turns(page)).toEqual([]);
  await page.evaluate(() => window.ssConcierge.setUnavailable(false));
  await expect(notice(page)).toHaveText('');
  await expect(statusRegion(page)).toHaveText('');
  await page.evaluate(() => window.ssConcierge.say('Is it quiet now?'));
  expect((await turns(page)).map((t) => t.text)).toEqual(['Is it quiet now?']);
});

// ---------------------------------------------------------------------------------------------------------------------
test('screen change: an addition waits the gap after focus reaches the h1, in order, and none is lost', async ({ page }, testInfo) => {
  await open(page, testInfo, { mount: {} }); // the product's gap
  await page.evaluate(() => window.ssConcierge.say('Is it step-free?'));
  await expect.poll(async () => (await added(page)).length).toBe(1); // the article is in the log
  const seen = await page.evaluate(async (ok) => {
    const c = window.ssConcierge;
    c.screenChange('Review your booking'); // hush, then focus on the new h1
    c.delta(`${ok.step} `);
    c.delta(`${ok.price} `);
    c.delta('Check-in is on 14 March 2027.');
    c.finish('completed');
    await new Promise((resolve) => setTimeout(resolve, 1_100));
    return { focusAt: c.focusAt, added: c.added.slice(1), active: document.activeElement?.id ?? '' };
  }, OK);
  expect(seen.added.map((a) => a.text)).toEqual([OK.step, OK.price, OK.checkIn]);
  expect((seen.added[0]?.at ?? 0) - seen.focusAt).toBeGreaterThanOrEqual(GAP_MS - 5);
  for (let i = 1; i < seen.added.length; i += 1) {
    expect((seen.added[i]?.at ?? 0) - (seen.added[i - 1]?.at ?? 0)).toBeGreaterThanOrEqual(GAP_MS - 5);
  }
  expect(seen.added.map((a) => a.focusId)).toEqual(['screen-title', 'screen-title', 'screen-title']); // focus never left the h1
  expect(seen.active).toBe('screen-title'); // the log never took it
});

test('screen change: the busy state and "still thinking" also wait, so the status never speaks over the new h1', async ({ page }, testInfo) => {
  await open(page, testInfo, { mount: {} });
  // The busy state is due about one gap after the question heading; the screen changes before it, so it must wait out
  // the quiet window that starts at the focus move.
  const busy = await page.evaluate(async () => {
    const c = window.ssConcierge;
    c.say('Is breakfast included?');
    await new Promise((resolve) => setTimeout(resolve, 200));
    c.screenChange('Review your booking'); // quiet until 250 ms after this focus move
    await new Promise((resolve) => setTimeout(resolve, 700));
    return { focusAt: c.focusAt, status: c.status.slice(), statusAt: c.statusAt.slice() };
  });
  expect(busy.status[0]).toBe('Working on it');
  expect((busy.statusAt[0] ?? 0) - busy.focusAt).toBeGreaterThanOrEqual(GAP_MS - 5);
  // The port says slow right after a screen change: "still thinking" waits behind the quiet window too.
  const slow = await page.evaluate(async () => {
    const c = window.ssConcierge;
    c.screenChange('Pay the deposit');
    const seen = c.status.length;
    c.slow();
    await new Promise((resolve) => setTimeout(resolve, 700));
    return { focusAt: c.focusAt, status: c.status.slice(seen), statusAt: c.statusAt.slice(seen) };
  });
  expect(slow.status).toEqual(['Still thinking. One moment.']);
  expect((slow.statusAt[0] ?? 0) - slow.focusAt).toBeGreaterThanOrEqual(GAP_MS - 5);
});

test('suggestions carry the flow generation from when the turn started, not a later one', async ({ page }, testInfo) => {
  await open(page, testInfo, { mount: { ...FAST, suggest: ['review'] } });
  await page.evaluate(() => {
    const c = window.ssConcierge;
    c.flowGen = 3;
    c.say('Can I go on?');
    c.flowGen = 4; // the visitor moved to the next step while the answer was coming
    c.delta('Yes, you can review it now.\n');
    c.delta('SUGGEST: review\n');
    c.finish('completed');
  });
  await expect(page.getByRole('button', { name: 'Review your booking' })).toBeVisible();
  expect(await page.evaluate(() => window.ssConcierge.proposed)).toEqual([{ id: 'review', gen: 3 }]);
});

// ---------------------------------------------------------------------------------------------------------------------
test('keyboard: type and press Enter, or Tab to Ask and press Enter; focus stays on the field; an empty field asks nothing', async ({ page }, testInfo) => {
  await open(page, testInfo, { mount: FAST });
  const field = page.getByRole('textbox', { name: 'Ask a question' });
  await page.locator('#screen-title').focus();
  await page.keyboard.press('Tab');
  await expect(field).toBeFocused();
  await page.keyboard.press('Enter');
  expect(await turns(page)).toEqual([]);
  await page.keyboard.type('Is breakfast included?');
  await page.keyboard.press('Enter');
  expect((await turns(page)).map((t) => t.text)).toEqual(['Is breakfast included?']);
  await expect(field).toBeFocused();
  await expect(field).toHaveValue('');
  await page.evaluate(() => window.ssConcierge.finish('completed'));
  await page.keyboard.type('Is the lift near?');
  await page.keyboard.press('Tab');
  await expect(page.getByRole('button', { name: 'Ask', exact: true })).toBeFocused();
  await page.keyboard.press('Enter');
  expect((await turns(page)).map((t) => t.text)).toEqual(['Is breakfast included?', 'Is the lift near?']);
  await expect(field).toBeFocused();
  await expect(log(page).getByRole('heading', { level: 3 })).toHaveText(['Is breakfast included?', 'Is the lift near?']);
});

test('the question is capped, and only a step context goes with it', async ({ page }, testInfo) => {
  await open(page, testInfo, { mount: FAST });
  await page.evaluate((n) => window.ssConcierge.say('q'.repeat(n + 100)), QUESTION_MAX);
  const [turn] = await turns(page);
  expect(turn?.text.length).toBe(QUESTION_MAX);
  expect(turn?.slyData).toEqual({ step: 'choose-room' });
  expect(await page.locator('input').getAttribute('maxlength')).toBe(String(QUESTION_MAX));
});

test('nothing leaves the page: no request but its own files, no storage, no cookie', async ({ page }, testInfo) => {
  const requests: string[] = [];
  page.on('request', (r) => requests.push(r.url()));
  await open(page, testInfo, { mount: WITH_SUGGEST });
  await richAnswer(page);
  expect(requests.filter((u) => !u.startsWith('file:'))).toEqual([]);
  const kept = await page.evaluate(() => {
    try {
      return { local: localStorage.length, session: sessionStorage.length, cookie: document.cookie };
    } catch {
      return null; // storage is blocked for file:// in this engine: nothing could have been kept
    }
  });
  expect(kept === null || (kept.local === 0 && kept.session === 0 && kept.cookie === '')).toBe(true);
});

test('prefers-reduced-motion: the answer adds no animation or transition', async ({ page }, testInfo) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await open(page, testInfo, { mount: WITH_SUGGEST });
  await richAnswer(page);
  const moving = await page.evaluate(
    () =>
      [...document.querySelectorAll('[data-ss-concierge] *')].filter((el) => {
        const cs = getComputedStyle(el);
        return (cs.animationName !== 'none' && cs.animationDuration !== '0s') || cs.transitionDuration.split(',').some((d) => parseFloat(d) > 0);
      }).length,
  );
  expect(moving).toBe(0);
});
