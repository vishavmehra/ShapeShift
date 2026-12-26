/**
 * The Concierge output path on the real thing (gaps T-061, TD-26, A-115; flow.md S-20; prompts §3):
 * a question goes through the real reference runtime (pinned 59efd72, the hotel's own actions) and the real turn port
 * (ports/turn-port.ts); the model is scripted at the network (`stubModel`), so no provider is called. What this adds to
 * tests/concierge (a fake turn): the runtime's own stream events carry the fields the module reads, a tool's result
 * really is evidence, a provider HTTP 429 really reaches the busy notice, and onSlow really fires at TURN_SLOW_MS.
 *
 * The shaped booking page has no question box yet (the shell wires `mountConcierge`; scratchpad/integration/b2/
 * shell-hook.txt), so the Concierge is mounted on the seam page (tests/seams), beside the real ports.
 */
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { MODEL_PATH, sse } from '../support/assistant';
import { openSeams } from '../support/seams';

/** The real runtime takes four model round trips and a sandboxed tool call for one question. */
const SLOW = { timeout: 25_000 };
const COULD_NOT_SAY = "I couldn't say that clearly.";
/** config-and-thresholds.md TURN_SLOW_MS (6 s): the oracle, not read from the source. */
const TURN_SLOW_MS = 6_000;
const GUEST = { name: 'Asha Verma', email: 'asha@example.com' };

/** What the seam bundle exports for this spec (tests/seams/entry.ts); only the members used here. */
interface Core {
  en: Record<string, unknown>;
  defineSsLog(gapMs: number): void;
  buildCopyTable(file: object): { ok: boolean; table: unknown };
  createCopyText(table: unknown, glossary: unknown, locale: string): unknown;
  mountConcierge(deps: Record<string, unknown>): { say(q: string): void; setUnavailable(on: boolean): void };
  buildStepContext(step: object, plan: object, copy: unknown, extra: object): Record<string, unknown>;
}
interface Mounted {
  proposed: { id: string; gen: number }[];
  accepted: string[];
  contexts: Record<string, unknown>[];
  say(q: string): void;
}
declare global {
  interface Window {
    __concierge: Mounted;
  }
}

/** Attach the real ports, then mount the Concierge on the real turn port with the hotel's own data as evidence. */
async function mount(page: Page): Promise<void> {
  await page.evaluate(async () => {
    const seams = window.__seams;
    seams.attach();
    const core = seams.core as unknown as Core;
    core.defineSsLog(250);
    const [glossary, rooms] = await Promise.all([
      fetch('/glossary.json').then((r) => r.json() as Promise<unknown>),
      fetch('/data/rooms.json').then((r) => r.json() as Promise<unknown>),
    ]);
    const built = core.buildCopyTable({
      ...core.en,
      'conv.suggest.review': { text: 'Review your booking' },
      'step.choose.title': { text: 'Choose your room' },
      'opt.garden': { text: 'Garden room' },
    });
    if (!built.ok) throw new Error('copy table invalid');
    const copy = core.createCopyText(built.table, glossary, 'en-IN');
    const plan = { v: 2, step: 'choose-room', nodes: [{ c: 'ss-choice-list', options: [{ value: 'garden', label: 'opt.garden' }] }] };
    const host = document.createElement('div');
    document.body.append(host);
    const state: Mounted = { proposed: [], accepted: [], contexts: [], say: () => undefined };
    const concierge = core.mountConcierge({
      host,
      turn: seams.ports.turn,
      copy,
      glossary,
      locale: 'en-IN',
      currency: 'INR',
      evidence: () => [rooms],
      // What the model is told about the screen: ids, a title and option names (T-073), through the real runtime.
      context: () => {
        const ctx = core.buildStepContext({ id: 'choose-room', title_key: 'step.choose.title' }, plan, copy, {
          suggestable: ['review'],
          dataOptions: ['Harbour suite'],
        });
        state.contexts.push(ctx);
        return ctx;
      },
      suggest: {
        allowed: () => ['review'],
        gen: () => 5,
        propose: (id: string, gen: number) => void state.proposed.push({ id, gen }),
        accept: (id: string) => void state.accepted.push(id),
      },
    });
    state.say = (q) => concierge.say(q);
    window.__concierge = state;
  });
}

const log = (page: Page) => page.getByRole('log');
const notice = (page: Page) => page.locator('[data-ss-notice]');
const ask = (page: Page, question: string) => page.evaluate((q) => window.__concierge.say(q), question);

/**
 * The hotel's network is two agents: the front desk calls `rates_desk`, which calls the site's read actions
 * (`website_*`). The model is scripted for both, told apart by the tools each is offered: the front desk asks the rates
 * desk, the rates desk reads the room and reports `facts`, and the front desk answers with `reply`.
 */
async function scriptHotelModel(page: Page, facts: string, reply: string): Promise<{ calls: () => number }> {
  let calls = 0;
  const toolCall = (name: string, args: object) => ({
    tool_calls: [{ index: 0, id: `call-${calls}`, type: 'function', function: { name, arguments: JSON.stringify(args) } }],
  });
  await page.route(`**${MODEL_PATH}`, async (route) => {
    calls += 1;
    const body = JSON.parse(route.request().postData() ?? '{}') as { messages: { role: string }[]; tools?: { function: { name: string } }[] };
    const front = (body.tools ?? []).some((tool) => tool.function.name === 'rates_desk');
    const answered = body.messages.some((message) => message.role === 'tool');
    let delta: object;
    if (front) delta = answered ? { content: reply } : toolCall('rates_desk', { request: 'The Garden room: floor, access, breakfast, cleaning fee and price.' });
    else delta = answered ? { content: facts } : toolCall('website_get_room_details', { room: 'garden' });
    const calling = 'tool_calls' in delta;
    await route.fulfill({ status: 200, contentType: 'text/event-stream', body: sse(delta, calling ? 'tool_calls' : 'stop') });
  });
  return { calls: () => calls };
}

/** Everything the page sent to the model, as text (the runtime POSTs OpenAI-style JSON). */
function modelBodies(page: Page): string[] {
  const bodies: string[] = [];
  page.on('request', (request) => {
    if (request.method() === 'POST' && new URL(request.url()).pathname === MODEL_PATH) bodies.push(request.postData() ?? '');
  });
  return bodies;
}

test.describe('the Concierge on the real runtime and turn port', () => {
  // Booting the runtime and running a scripted turn through two agents is slow in Firefox and WebKit under load.
  test.describe.configure({ timeout: 90_000 });
  test.use({ actionTimeout: 20_000 });
  test('T-061 worked example: a tool result and the hotel data are evidence, a wrong number is not, and nothing personal goes out', async ({ page }) => {
    const errors = await openSeams(page);
    const bodies = modelBodies(page);
    const reply = [
      'The Garden room has a step-free entrance.',
      'The cleaning fee is ₹600.',
      'A night costs ₹4,100.',
      'A night costs ₹4,200.',
      'SUGGEST: review',
    ].join('\n');
    const model = await scriptHotelModel(page, 'The Garden room has a step-free entrance. The cleaning fee is 600 rupees.', reply);
    await mount(page);
    await page.evaluate(([name, email]) => {
      window.__seams.vault.set('guestName', name as string);
      window.__seams.vault.set('guestEmail', email as string);
    }, [GUEST.name, GUEST.email]);

    await ask(page, 'What is the Garden room like?');
    await expect(log(page).getByText('The Garden room has a step-free entrance.')).toBeVisible(SLOW);
    await expect(log(page).getByText('The cleaning fee is ₹600.')).toBeVisible(SLOW); // from the tool's own result
    await expect(log(page).getByText('A night costs ₹4,200.')).toBeVisible(SLOW); // from the hotel's own data
    await expect(log(page).getByText(COULD_NOT_SAY)).toHaveCount(1, SLOW);
    expect(await page.locator('body').innerText()).not.toContain('4,100'); // not on the page at all
    await expect(page.getByRole('button', { name: 'Review your booking' })).toBeVisible(SLOW);
    const suggestions = await page.evaluate(() => window.__concierge.proposed);
    expect(suggestions, 'the suggestion carries the flow generation given when the turn started').toEqual([{ id: 'review', gen: 5 }]);
    expect(model.calls(), 'the model was asked four times: front desk, rates desk, rates desk, front desk').toBe(4);
    await expect(notice(page)).toHaveText('', SLOW); // the wait notice is gone

    // What the model saw: the question and the tool result, never the guest, a vault key or the profile.
    expect(bodies.length).toBeGreaterThan(0);
    expect(bodies.some((body) => body.includes('What is the Garden room like?')), 'the question reached the front desk').toBe(true);
    for (const body of bodies) {
      for (const word of [GUEST.name, 'Asha', GUEST.email, 'guestName', 'guestEmail', 'ss.profile']) expect(body, `a model request holds "${word}"`).not.toContain(word);
    }
    // The context that went with the question holds ids and names only.
    const contexts = await page.evaluate(() => window.__concierge.contexts);
    expect(contexts).toEqual([{ allowedSteps: ['review'], stepTitle: 'Choose your room', visibleOptions: ['Garden room', 'Harbour suite'] }]);
    expect(errors, 'errors thrown by the page').toEqual([]);
  });

  test('busy: the proxy\'s own 429 body, or a provider\'s "HTTP 429"; any other failure is unavailable', async ({ page }) => {
    await openSeams(page);
    await mount(page);
    const answerWith = async (status: number, contentType: string, body: string): Promise<void> => {
      await page.unroute(`**${MODEL_PATH}`);
      await page.route(`**${MODEL_PATH}`, (route) => route.fulfill({ status, contentType, body }));
    };
    // The proxy (api-contracts §8.1): 429, text/plain "Questions are busy". The runtime shows a publisher-funded router's
    // plain-text refusal as it is (llm.js:138-141), so the error holds no status: the module must know the sentence.
    await answerWith(429, 'text/plain', 'Questions are busy');
    await ask(page, 'Is breakfast included?');
    await expect(log(page).getByText('Questions are busy right now. You can keep booking.')).toBeVisible(SLOW);
    // A provider answering a visitor's own key: JSON, so the runtime writes "(HTTP 429)" itself.
    await answerWith(429, 'application/json', JSON.stringify({ error: { message: 'Rate limit reached' } }));
    await ask(page, 'Is the lift near?');
    await expect(log(page).getByText('Questions are busy right now. You can keep booking.')).toHaveCount(2, SLOW);
    // Anything else, the proxy\'s own 404 here: not busy.
    await answerWith(404, 'text/plain', 'Not found');
    await ask(page, 'Is the pool open?');
    await expect(log(page).getByText('Questions are unavailable right now. You can still book.')).toBeVisible(SLOW);
    await expect(log(page).getByRole('article')).toHaveCount(3);
    await expect(notice(page)).toHaveText('');
  });

  test('the busy state shows at once; "still thinking" comes from the turn port after TURN_SLOW_MS, not before', async ({ page }) => {
    test.setTimeout(60_000);
    await openSeams(page);
    await mount(page);
    await page.route(`**${MODEL_PATH}`, async (route) => {
      await new Promise((resolve) => setTimeout(resolve, TURN_SLOW_MS + 1_500));
      await route.fulfill({ status: 200, contentType: 'text/event-stream', body: sse({ content: 'Breakfast is extra.' }, 'stop') });
    });
    const sentAt = Date.now();
    await ask(page, 'Is breakfast included?');
    await expect(notice(page)).toHaveText('Working on it', { timeout: 10_000 });
    expect(Date.now() - sentAt, 'the busy state is not behind a threshold').toBeLessThan(TURN_SLOW_MS - 1_000);
    await expect(notice(page)).toHaveText('Still thinking. One moment.', { timeout: TURN_SLOW_MS + 4_000 });
    expect(Date.now() - sentAt, 'not before the port says slow').toBeGreaterThanOrEqual(TURN_SLOW_MS - 500);
    await expect(log(page).getByText('Breakfast is extra.')).toBeVisible({ timeout: 10_000 });
    await expect(notice(page)).toHaveText('');
  });

  test('a tap does not wait for a pending question: a direct read finishes while the answer is still on its way', async ({ page }) => {
    await openSeams(page);
    await mount(page);
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => (release = resolve));
    await page.route(`**${MODEL_PATH}`, async (route) => {
      await gate;
      await route.fulfill({ status: 200, contentType: 'text/event-stream', body: sse({ content: 'Breakfast is extra.' }, 'stop') });
    });
    await ask(page, 'Is breakfast included?');
    await expect(notice(page)).toHaveText('Working on it');
    const outcome = await page.evaluate(() => window.__seams.ports.runDirect('get_policies', {}));
    expect(outcome.receipt.status).toBe('succeeded');
    await expect(notice(page), 'the question is still pending').toHaveText('Working on it');
    expect(await log(page).getByText('Breakfast is extra.').count()).toBe(0);
    release();
    await expect(log(page).getByText('Breakfast is extra.')).toBeVisible(SLOW);
  });
});
