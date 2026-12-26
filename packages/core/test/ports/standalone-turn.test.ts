// T-704 (privacy §10I.1, PRV-14): a chat turn with no Site-mode flow behind it carries no guest details, and the site refuses the booking it may propose.
// The runtime has no sly_data provider: only the direct-action port puts the visitor's vault values on an item (`item.slyData`, seams.txt §3.4); a turn
// the chat starts gives the model's tool call none. The real hotel `book_room` is the site side; the fake registry copies the runtime's own rule that an
// action sees only the sly_data its item carries, for the keys it reads (fake-engine.ts `pickSly`). No runtime code, no new core code.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createTurnPort } from '../../src/ports/turn-port';
import { createHotelBackend } from '../../../../sites/hotel/backend/hotel-backend.js';
import { memoryStore } from '../../../../sites/hotel/backend/stores.js';
import { contracts } from '../../../../sites/hotel/backend/contracts.js';
import { loadSite } from '../../../../sites/hotel/test/load-site.js';
import { asEngine, FakeEngine } from './fake-engine';

type Run = (args: Record<string, unknown>, slyData?: Record<string, unknown>) => unknown;
const GUEST = { guestName: 'Asha Verma', guestEmail: 'asha@example.com' } as const;
const STAY = { room: 'garden', checkIn: '2027-02-10', nights: 2, guests: 2 } as const;
const SLY_READS = (contracts as unknown as { book_room: { slyReads: string[] } }).book_room.slyReads;

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

function hotel() {
  const backend = createHotelBackend({ ...loadSite(), store: memoryStore(), clock: () => new Date('2026-12-21T06:30:00Z') }) as { actions: Record<string, Run> };
  const engine = new FakeEngine();
  // What the page's site-actions.js does with a refusal: the receipt's result names the code (agentified-book.test.mjs); nothing else changes.
  const ref = engine.register({
    name: 'book_room',
    effect: 'irreversible',
    slyData: { reads: [...SLY_READS], writes: [] },
    execute: (args, ctx) => {
      try {
        return backend.actions['book_room']?.(args as Record<string, unknown>, ctx.slyData);
      } catch (e) {
        const err = e as { code?: string; field?: string };
        return { ok: false, code: err.code, field: err.field };
      }
    },
  });
  const holdId = (backend.actions['hold_room']?.(STAY) as { holdId: string }).holdId;
  const args = { holdId, ...STAY };
  const book = async (slyData?: Record<string, string>) => {
    const plan = engine.actions.prepare({ action: ref, arguments: args });
    if (slyData !== undefined) plan.forEach((item) => ((item as { slyData?: unknown }).slyData = slyData)); // what the direct-action port does, and only it
    const receipts = await engine.actions.execute(plan, async () => true, 'inv-1');
    return receipts?.[0];
  };
  return { backend, engine, book, holdId };
}

describe('a standalone chat turn (no flow, no vault)', () => {
  it('(a) reaches the runtime with the question and no sly_data: no guest field, no guest value', async () => {
    const { engine } = hotel();
    const port = createTurnPort({ engine: asEngine(engine) });
    const question = 'Please book the garden room for my stay';
    const running = port.run(question);
    await vi.advanceTimersByTimeAsync(0);
    engine.streams[0]?.push({ type: 'turn.completed', result: { text: 'ok' } });
    await running;

    expect(engine.streamCalls).toEqual([{ text: question, options: {} }]); // the prompt is the question as asked: the port adds nothing to it
    expect(engine.slyData).toEqual({}); // the runtime kept none either
    const sent = JSON.stringify(engine.streamCalls);
    for (const field of SLY_READS) expect(sent).not.toContain(field);
    for (const value of Object.values(GUEST)) expect(sent).not.toContain(value);
  });

  it('(b) the booking the model proposes is refused by the site: DETAILS_INVALID, nothing booked', async () => {
    const { book, backend, holdId } = hotel();
    const receipt = await book(); // no item.slyData: the runtime hands the action none
    expect(receipt?.status).toBe('succeeded'); // the site answered; the answer is the refusal
    expect(receipt?.result).toEqual({ ok: false, code: 'DETAILS_INVALID', field: 'guestName' });
    expect(backend.actions['find_booking']?.({ holdId })).toEqual({ found: false });
  });

  it('control: the same call with the details the direct-action port supplies books, so the refusal above is the missing sly_data', async () => {
    const { book, backend, holdId } = hotel();
    const receipt = await book({ ...GUEST });
    expect(receipt?.status).toBe('succeeded');
    expect(receipt?.result).toMatchObject({ status: 'confirmed' });
    expect(backend.actions['find_booking']?.({ holdId })).toMatchObject({ found: true });
    expect(JSON.stringify(receipt)).not.toContain(GUEST.guestEmail); // and the details do not come back in the receipt
  });
});
