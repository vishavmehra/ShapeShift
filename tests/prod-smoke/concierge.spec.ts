/**
 * The Concierge (the hotel's chat, the reference runtime mounted in #agent-app) with a question that is safe for the mock proxy and cheap
 * for a real provider: "Reply with the single word ok." (packages/proxy/mocks/ss-concierge.json has a canned answer for it). One model call.
 * It asserts the round trip, not the words: the request answers 200 as an event stream and the chat shows no error line. On a deployed origin the
 * answer must not come from the proxy's mock (X-Nsdeploy-LLM-Route).
 */
import { expect, test } from '@playwright/test';
import { ask, chat, MODEL_PATH, openAssistant } from '../support/assistant';
import { startTestSession } from './support/session';
import { targets } from './support/targets';

test.describe.configure({ timeout: 120_000 }); // the chain may fail over before the first byte: the total budget is 45 s (config-and-thresholds.md)
const QUESTION = 'Reply with the single word ok.';
const ROUTE_HEADER = 'x-nsdeploy-llm-route';

test('concierge: one safe question gets a streamed answer and no error line', async ({ page }) => {
  await startTestSession(page, targets.hotel);
  await openAssistant(page);
  const sent = page.waitForResponse((r) => r.request().method() === 'POST' && new URL(r.url()).pathname === MODEL_PATH);
  await ask(page, QUESTION);
  const response = await sent;
  expect(response.status(), 'the proxy answers').toBe(200);
  expect(response.headers()['content-type'] ?? '').toMatch(/^text\/event-stream/);
  if (!targets.local) expect(response.headers()[ROUTE_HEADER], 'a deployed proxy must not answer from its mock').not.toBe('mock');
  await expect(chat(page).send).toBeEnabled({ timeout: 60_000 }); // the turn is over
  await expect(page.getByText(/⚠️/)).toHaveCount(0);
  await expect(chat(page).input).toBeEnabled();
});
