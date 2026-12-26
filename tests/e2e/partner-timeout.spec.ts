/**
 * partner-timeout (T-410; flow.md S-30 "peer silent", technical-doc §7, A/Q7): a partner turn that goes quiet is
 * let go at PARTNER_ABANDON_MS (20 s), the lock is freed for the next turn, and whatever the partner says afterwards is
 * dropped: never shown, never counted as the current turn. The unit test is packages/core/test/ports/turn-port.test.ts;
 * this one runs the real runtime (pinned 59efd72) and the real ports on the seams page, with a model that stays silent
 * until the test lets it speak. Time is the page's own clock (page.clock): the 20 s are moved, not waited.
 * The runtime has no cancel seam (scratchpad/upstream-turn-cancel.md): it keeps the abandoned turn running, and the port
 * is what makes its late events harmless.
 */
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { PARTNER_ABANDON_MS, TURN_SLOW_MS } from '../../packages/core/src/config/thresholds';
import { MODEL_PATH, sse } from '../support/assistant';
import { TODAY } from '../support/hotel';
import { SEAMS_PATH } from '../support/seams';

interface TurnApi {
  run(text: string, options: object, handlers: { onEvent(event: unknown): void; onSlow(): void }): Promise<{ status: string }>;
  isCurrent(): boolean;
  generation(): number;
}
declare global {
  interface Window {
    __b18Turns: { events: string[]; slow: number; outcomes: Record<string, string> };
  }
}

const LATE = 'LATE-ANSWER-FROM-THE-PARTNER';
const NEXT = 'The second turn answers.';

/** The seams page with the page clock installed (time flows, and runFor moves it), the ports attached and the recorder in place. */
async function open(page: Page): Promise<void> {
  await page.clock.install({ time: new Date(TODAY) });
  await page.goto(SEAMS_PATH);
  await page.evaluate(() => window.__seams.ready);
  await page.evaluate(() => {
    window.__seams.attach();
    window.__b18Turns = { events: [], slow: 0, outcomes: {} };
  });
}

/** Starts a turn in the page; its events, slow notice and outcome are recorded under `name`. */
const start = (page: Page, name: string): Promise<void> =>
  page.evaluate((n) => {
    const turn = (window.__seams.ports as unknown as { turn: TurnApi }).turn;
    void turn
      .run(n, {}, { onEvent: (event) => window.__b18Turns.events.push(`${n}:${JSON.stringify(event)}`), onSlow: () => (window.__b18Turns.slow += 1) })
      .then((outcome) => (window.__b18Turns.outcomes[n] = outcome.status));
  }, name);

const outcomes = (page: Page): Promise<Record<string, string>> => page.evaluate(() => window.__b18Turns.outcomes);
const eventsOf = (page: Page, name: string): Promise<string[]> => page.evaluate((n) => window.__b18Turns.events.filter((e) => e.startsWith(`${n}:`)), name);

test('a turn silent for 20 s is abandoned; its late answer is dropped; the next turn runs and is the only one heard', async ({ page }) => {
  test.slow();
  let asked = 0;
  let speak!: () => void;
  const silence = new Promise<void>((resolve) => (speak = resolve));
  await page.route(`**${MODEL_PATH}`, async (route) => {
    asked += 1;
    if (asked === 1) await silence; // the first turn's partner says nothing until the test lets it
    const content = asked === 1 ? LATE : NEXT;
    await route.fulfill({ status: 200, contentType: 'text/event-stream', body: sse({ content }, 'stop') });
  });
  await open(page);

  await start(page, 'first');
  await expect.poll(() => asked, { message: 'the first turn reached the model' }).toBe(1);

  // Just short of the limit: still waiting (the slow notice has come, TURN_SLOW_MS in).
  await page.clock.runFor(PARTNER_ABANDON_MS - 1_000);
  expect(await outcomes(page), 'not abandoned before PARTNER_ABANDON_MS').toEqual({});
  expect(await page.evaluate(() => window.__b18Turns.slow), `one "still thinking" after ${TURN_SLOW_MS} ms`).toBe(1);

  await page.clock.runFor(1_500);
  await expect.poll(() => outcomes(page), { message: 'abandoned at PARTNER_ABANDON_MS' }).toEqual({ first: 'abandoned' });
  expect(await page.evaluate(() => (window.__seams.ports as unknown as { turn: TurnApi }).turn.isCurrent()), 'no turn is current any more').toBe(false);

  // The lock is free: the next turn is asked, answered and heard.
  await start(page, 'second');
  await expect.poll(() => outcomes(page), { message: 'the second turn completed' }).toEqual({ first: 'abandoned', second: 'completed' });
  const heard = await eventsOf(page, 'second');
  expect(heard.some((e) => e.includes(NEXT)), 'the second turn was heard (the recorder sees text)').toBe(true);

  // Now the partner speaks, late. Nothing of it reaches a handler of either turn.
  speak();
  await page.waitForTimeout(1_000); // the stream is read and finished in the page by now
  expect((await eventsOf(page, 'first')).filter((e) => e.includes(LATE)), 'late text reaching the abandoned turn\'s handler').toEqual([]);
  expect((await page.evaluate(() => window.__b18Turns.events)).filter((e) => e.includes(LATE)), 'late text reaching any handler').toEqual([]);
  expect(await eventsOf(page, 'second'), 'the second turn heard nothing more').toEqual(heard);
  expect(await outcomes(page), 'the abandoned turn stays abandoned').toEqual({ first: 'abandoned', second: 'completed' });
});

test('a turn that answers in time completes, and its abandon timer does not fire later', async ({ page }) => {
  test.slow();
  await page.route(`**${MODEL_PATH}`, (route) => route.fulfill({ status: 200, contentType: 'text/event-stream', body: sse({ content: NEXT }, 'stop') }));
  await open(page);
  await start(page, 'quick');
  await expect.poll(() => outcomes(page)).toEqual({ quick: 'completed' });
  await page.clock.runFor(PARTNER_ABANDON_MS * 2); // the timer was cleared with the turn: nothing fires afterwards
  expect(await outcomes(page)).toEqual({ quick: 'completed' });
});
