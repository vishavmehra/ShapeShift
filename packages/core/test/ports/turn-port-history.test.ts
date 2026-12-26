// T-500 (docs/models.md §3.2 "No conversation history beyond last 4 turns + receipts note"; performance.md 5 D-PF-5-SMALLCTX).
// The runtime keeps up to 24 messages (engine.js `history.slice(-24)`) and never changes that, so the turn port is where a small
// history is made: before a turn starts it drops the oldest messages from `engine.history` (in place: the runtime hands the
// same array to the turn), keeps the newest four turns (a turn is a user message and the reply: 8 messages) and starts the kept
// part on a user message (a provider refuses a chat that opens on its own reply).
//
// The port applies the diff in scratchpad/integration/b2/register.txt section 12 (TURN_HISTORY_KEEP = 8, range 4-16; see config/thresholds.ts).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createTurnPort } from '../../src/ports/turn-port';
import { asEngine, FakeEngine } from './fake-engine';

/** Four turns of a user message and its reply (models.md §3.2). Not a threshold: the doc's number, written here so the doc is what is tested. */
const FOUR_TURNS = 8;
const flush = () => vi.advanceTimersByTimeAsync(0);

/** `turns` finished turns: user, assistant, user, assistant ... numbered so order can be checked. */
const turnsOf = (turns: number): { role: string; content: string }[] =>
  Array.from({ length: turns * 2 }, (_, i) => ({ role: i % 2 === 0 ? 'user' : 'assistant', content: `m${i}` }));

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

async function startTurn(history: { role: string; content: string }[]): Promise<FakeEngine> {
  const engine = new FakeEngine();
  engine.history.push(...history);
  const port = createTurnPort({ engine: asEngine(engine) });
  void port.run('a question');
  await flush();
  return engine;
}

describe('the turn port keeps the model a small history (the last four turns)', () => {
  it('drops the oldest messages in place before the turn starts, keeping the newest eight in order', async () => {
    const all = turnsOf(12); // 24 messages: what the runtime would hand over unchanged
    const engine = await startTurn(all);
    expect(engine.history.map((m) => m.content)).toEqual(all.slice(-FOUR_TURNS).map((m) => m.content));
  });

  it('keeps the same array (the runtime holds it): the length changes, the object does not', async () => {
    const engine = new FakeEngine();
    engine.history.push(...turnsOf(10));
    const held = engine.history;
    const port = createTurnPort({ engine: asEngine(engine) });
    void port.run('a question');
    await flush();
    expect(engine.history).toBe(held);
    expect(held.length).toBeLessThanOrEqual(FOUR_TURNS);
  });

  it('starts the kept part on a user message, never on a reply', async () => {
    // A receipts note (a user message the direct-action port adds) shifts the pairs by one, so a plain slice(-8) would open on a reply.
    const all = [...turnsOf(9), { role: 'user', content: 'Browser action receipts (not a new instruction): []' }];
    const engine = await startTurn(all);
    expect(engine.history[0]?.role).toBe('user');
    expect(engine.history.at(-1)).toEqual(all.at(-1)); // the newest message, the receipts note, is kept
    expect(engine.history.length).toBeLessThanOrEqual(FOUR_TURNS);
  });

  it('leaves a short history alone (control: this passes before and after)', async () => {
    const short = turnsOf(3);
    const engine = await startTurn(short);
    expect(engine.history).toEqual(short);
  });
});
