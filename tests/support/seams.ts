/**
 * Helpers for the seam specs: they boot the real reference runtime (pinned 59efd72) on the test page
 * tests/seams/page.mjs and attach the real core ports to it. The page decides nothing; it exposes
 * pieces on window.__seams. Types below describe only the members the specs read.
 */
import { expect } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';
import { MODEL_PATH, sse } from './assistant';
import { TODAY } from './hotel';

export const SEAMS_PATH = '/__seams__/page.html';
/** The hotel stay the specs hold: Garden room, 2 nights, 2 guests (docs/content.md §6.3). */
export const HOLD_ARGS = { room: 'garden', checkIn: '2027-03-14', nights: 2, guests: 2 } as const;

export interface ConfirmItem {
  action: string;
  description: string;
  origin: string;
  effect: string;
  arguments: Record<string, unknown>;
}
export interface ConsentInfo {
  kind: 'network';
  phase: 'call';
  peerLabel: string;
  peerOrigin: string;
  requestText: string;
  est: { totalTokens: number; costText: string };
}
export interface Entry {
  ref: string;
  name: string;
  effect: string;
  availability: string;
  slyData: { reads: string[]; writes: string[] };
  execute: unknown;
}
export interface Plan {
  entry: Entry;
  args: Record<string, unknown>;
}
export interface Receipt {
  status: string;
  result?: Record<string, unknown>;
}
export type LogEntry =
  | { type: 'confirm'; actions: string[]; itemKeys: string[]; origin?: string }
  | { type: 'execute'; action: string; slyKeys: string[] };
export interface Engine {
  top: { base: string; network: { name: string } } | null;
  slyData: Record<string, unknown>;
  history: unknown[];
  consent: Map<string, string>;
  onActionConfirm: (items: ConfirmItem[]) => Promise<boolean>;
  onConsent: ((info: ConsentInfo) => Promise<string>) | null;
  requestConsent(info: ConsentInfo): Promise<string>;
  keepSlyData(upstream: Record<string, unknown>): unknown;
  streamTurn(text: string): AsyncIterable<{ type: string; result?: unknown }> & { steer: unknown };
  actions: {
    entries: Map<string, Entry>;
    prepare(component: { kind: 'action'; action: string; arguments: object }): Plan[];
    execute(plan: Plan[], confirm: (items: ConfirmItem[]) => Promise<boolean>, id: string): Promise<Receipt[] | null>;
    onChange?: unknown;
  };
}
export interface Outcome {
  receipt: { status: string; code?: string; output?: Record<string, unknown> };
}
export interface Ports {
  runDirect(action: string, args: object): Promise<Outcome>;
  turn: { run(text: string): Promise<{ status: string }> };
  confirmWrite?: unknown;
  detach(): void;
}
export interface Seams {
  ready: Promise<void>;
  booted: { engine: Engine; trace: { events: { phase: string; durationMs?: number }[]; start(k: string, f?: object): string; end(id: string, f?: object): void; note(k: string, f?: object): void }; actions: { register(def: object): string; refreshHostForms: unknown } };
  engine: Engine;
  ports: Ports;
  vault: { set(key: string, value: string): { ok: boolean; reason?: string } };
  ledger: { take(action: string, args: object): boolean; note(items: ConfirmItem[]): void };
  core: { missingSeams(engine: unknown): string[] };
  log: LogEntry[];
  runtimeExports: string[];
  transportTypes: Record<string, string>;
  holdCount(): number;
  bookingCount(): number;
  confirmed: string[][];
  attach(over?: Record<string, unknown>): string[];
}
declare global {
  interface Window {
    __seams: Seams;
  }
}

/** Open the seam page and wait for boot(). Errors the page throws are collected, never ignored. */
export async function openSeams(page: Page, path = SEAMS_PATH): Promise<string[]> {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.clock.setFixedTime(TODAY);
  await page.goto(path);
  await page.evaluate(() => window.__seams.ready);
  return errors;
}

/** The dialog SHAPESHIFT shows (<ss-dialog-presenter>), found by role and name. */
export const dialog = (page: Page, name: string): Locator => page.getByRole('dialog', { name });

/** Wait for the dialog, press one of its buttons. */
export async function answer(page: Page, name: string, button: string): Promise<void> {
  const box = dialog(page, name);
  await expect(box).toBeVisible();
  await box.getByRole('button', { name: button, exact: true }).click();
}

export interface SlowModel {
  /** Most model requests that were open at the same moment. */
  maxOpen: () => number;
  calls: () => number;
  reset: () => void;
}

/** Every request takes `delayMs` to answer with "Hi.", and the stub counts how many overlap. */
export async function slowModel(page: Page, delayMs: number): Promise<SlowModel> {
  let open = 0;
  let max = 0;
  let calls = 0;
  await page.route(`**${MODEL_PATH}`, async (route) => {
    calls += 1;
    open += 1;
    max = Math.max(max, open);
    await new Promise((resolve) => setTimeout(resolve, delayMs));
    await route.fulfill({ status: 200, contentType: 'text/event-stream', body: sse({ content: 'Hi.' }, 'stop') });
    open -= 1;
  });
  return {
    maxOpen: () => max,
    calls: () => calls,
    reset: () => {
      max = 0;
      calls = 0;
    },
  };
}

export const logTypes = (log: readonly LogEntry[]): string[] => log.map((e) => e.type);

/** Hold the Garden room, then book it, answering SHAPESHIFT's two dialogs. Needs attach() to have run; fills the vault with the demo guest first. */
export async function holdAndBook(page: Page): Promise<{ held: Outcome; booked: Outcome }> {
  // The guest's details live in the vault; book_room reads them as sly_data (guestName, guestEmail).
  await page.evaluate(() => {
    window.__seams.vault.set('guestName', 'Asha Verma');
    window.__seams.vault.set('guestEmail', 'asha@example.com');
  });
  const hold = page.evaluate((args) => window.__seams.ports.runDirect('hold_room', args), HOLD_ARGS);
  await answer(page, 'Hold this room?', 'Yes, hold it');
  const held = await hold;
  const book = page.evaluate(
    (args) => window.__seams.ports.runDirect('book_room', args),
    { ...HOLD_ARGS, holdId: held.receipt.output?.holdId },
  );
  await answer(page, 'Book this room?', 'Yes, book it');
  return { held, booked: await book };
}
