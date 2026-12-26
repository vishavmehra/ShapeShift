/**
 * Helpers for the hotel home page's assistant (the reference runtime's chat, mounted in #agent-app).
 * Located by role and accessible name. Two ids are the exception: #ns-input and #ns-send are the
 * ids the judges' conformance check looks for, so one test asserts them (hotel-assistant.spec.ts).
 *
 * No model is called. stubModel() answers the runtime's POST /llm/v1/chat/completions from a script
 * (an OpenAI-style event stream, the format runtime/llm.js reads). The skill's ScriptedModel is not
 * used: it plugs into the runner's `ctx.llm` in Node and cannot be loaded in a page.
 */
import { expect } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';

export const MODEL_PATH = '/llm/v1/chat/completions';
/**
 * How long the runtime may take to mount the chat: it loads its modules and the site's JSON first. SS_E2E_BOOT_MS widens it for a run on a
 * deployed origin or a loaded machine (Firefox needed 15 s after the tap on production on 2026-12-26); the default is what the local suite uses.
 */
export const BOOT_MS = Number(process.env['SS_E2E_BOOT_MS'] ?? 20_000);

export function chat(page: Page): { input: Locator; send: Locator } {
  return {
    input: page.getByRole('textbox', { name: /^Type a request/ }),
    send: page.getByRole('button', { name: 'Send', exact: true }),
  };
}

/**
 * Counts how often any dialog is shown as a modal, so a test can assert "exactly one dialog" without
 * knowing which code opened it. Call before the first goto; read with dialogOpens().
 */
export async function countDialogOpens(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const w = window as unknown as { __dialogOpens: number };
    w.__dialogOpens = 0;
    const original = HTMLDialogElement.prototype.showModal;
    HTMLDialogElement.prototype.showModal = function (this: HTMLDialogElement) {
      w.__dialogOpens += 1;
      return original.call(this);
    };
  });
}
export const dialogOpens = (page: Page): Promise<number> =>
  page.evaluate(() => (window as unknown as { __dialogOpens?: number }).__dialogOpens ?? 0);

/** Open the home page and wait until the assistant's chat box is there. */
export async function openAssistant(page: Page, query = ''): Promise<void> {
  await page.goto(`index.html${query}`, { waitUntil: 'networkidle' });
  // networkidle can fire between the runtime's module fetches; booting is slow under load in Firefox/WebKit.
  await expect(chat(page).input).toBeVisible({ timeout: BOOT_MS });
}

/**
 * Type a request into the chat and send it: with Enter in the box (keyboard, the default) or by
 * clicking Send (pointer). They differ in WebKit, which does not focus a clicked button, so focus
 * ends up on the nearest focusable ancestor instead.
 */
export async function ask(page: Page, text: string, via: 'keyboard' | 'pointer' = 'keyboard'): Promise<void> {
  await chat(page).input.fill(text);
  if (via === 'pointer') await chat(page).send.click();
  else await chat(page).input.press('Enter');
}

/** True when keyboard focus is somewhere inside the runtime's chat UI. */
export const focusInChat = (page: Page): Promise<boolean> =>
  page.evaluate(() => document.activeElement?.closest('#agent-app') != null);

/** The page's request to the model gets a plain HTTP error, as on a server with no proxy. */
export async function noProxy(page: Page): Promise<void> {
  await page.route(`**${MODEL_PATH}`, (route) =>
    route.fulfill({ status: 404, contentType: 'text/plain', body: 'Not found' }),
  );
}

export interface ToolStep {
  /** Site action name; the runtime offers it to the model as `website_<name>`. */
  tool: string;
  /** Arguments; a function gets the previous tool's result (parsed JSON) when the step depends on it. */
  args: object | ((previous: Record<string, unknown>) => object);
}
export interface ModelStub {
  /** Every tool result the runtime sent back to the model, parsed, in order. */
  toolResults: Record<string, unknown>[];
  /** How many times the model was asked. */
  calls: () => number;
}

/** One OpenAI-style event stream: a single delta and the finish reason (the format runtime/llm.js reads). */
export const sse = (delta: object, finish: string) =>
  `data: ${JSON.stringify({ choices: [{ delta, finish_reason: finish }] })}\n\ndata: [DONE]\n\n`;

/**
 * Script the model: it calls each step's tool in turn, then answers with `reply`. The runtime
 * runs the tool exactly as for a real model, including the visitor's confirmation.
 */
export async function stubModel(page: Page, steps: ToolStep[], reply = 'Done.'): Promise<ModelStub> {
  const stub: ModelStub = { toolResults: [], calls: () => count };
  let count = 0;
  await page.route(`**${MODEL_PATH}`, async (route) => {
    count += 1;
    const body = JSON.parse(route.request().postData() ?? '{}') as { messages: { role: string; content: string }[] };
    const done = body.messages.filter((m) => m.role === 'tool');
    stub.toolResults = done.map((m) => JSON.parse(m.content) as Record<string, unknown>);
    const step = steps[done.length];
    const previous = (stub.toolResults.at(-1)?.result ?? {}) as Record<string, unknown>;
    const delta = step
      ? {
          tool_calls: [
            {
              index: 0,
              id: `call-${done.length + 1}`,
              type: 'function',
              function: {
                name: `website_${step.tool}`,
                arguments: JSON.stringify(typeof step.args === 'function' ? step.args(previous) : step.args),
              },
            },
          ],
        }
      : { content: reply };
    await route.fulfill({
      status: 200,
      contentType: 'text/event-stream',
      body: sse(delta, step ? 'tool_calls' : 'stop'),
    });
  });
  return stub;
}

export interface WriteProposal {
  /** One of the site's write actions, by name (hold_room, release_hold, extend_hold, book_room). */
  action: string;
  args: object;
  /** The button's label in the chat. */
  label: string;
}
export interface ProposalStub {
  /** Every tool name the runtime offered the model, over all requests (without duplicates). */
  offered: string[];
  /** How many times the model was asked. */
  calls: () => number;
}

/**
 * Script a model that proposes one of the hotel's writes as a button in the chat (a CRUSE "action" component
 * through render_cruse), then answers with `reply` once the runtime has accepted the proposal. A write is
 * never a tool of the hotel's Concierge (D-158), so a proposal is the only way a model can raise one; the
 * visitor presses the button, and the site declines it. The action's reference is the page's origin plus the
 * network name (runtime/actions.js `ref`).
 */
export async function stubWriteProposal(page: Page, proposal: WriteProposal, reply = 'Done.'): Promise<ProposalStub> {
  let count = 0;
  const stub: ProposalStub = { offered: [], calls: () => count };
  await page.route(`**${MODEL_PATH}`, async (route) => {
    count += 1;
    const body = JSON.parse(route.request().postData() ?? '{}') as {
      messages: { role: string }[];
      tools?: { function?: { name?: string } }[];
    };
    for (const tool of body.tools ?? []) {
      const name = tool.function?.name;
      if (name && !stub.offered.includes(name)) stub.offered.push(name);
    }
    const answered = body.messages.some((m) => m.role === 'tool');
    const action = `${new URL(route.request().url()).origin}/seabreeze_hotel#${proposal.action}`;
    const component = { kind: 'action', id: 'write', action, label: proposal.label, arguments: proposal.args };
    const delta = answered
      ? { content: reply }
      : {
          tool_calls: [
            {
              index: 0,
              id: 'call-1',
              type: 'function',
              function: { name: 'render_cruse', arguments: JSON.stringify({ presentation: { version: 1, components: [component] } }) },
            },
          ],
        };
    await route.fulfill({ status: 200, contentType: 'text/event-stream', body: sse(delta, answered ? 'stop' : 'tool_calls') });
  });
  return stub;
}
