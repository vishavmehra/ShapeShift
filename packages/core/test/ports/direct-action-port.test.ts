import fc from 'fast-check';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createActivity } from '../../src/ports/activity';
import { createDirectActionPort, DIRECT_ERROR_CODES } from '../../src/ports/direct-action-port';
import type { RuntimeConfirmHandler } from '../../src/types/presenter';
import { asEngine, FakeEngine, type ExecuteMode, type FakeActionDef } from './fake-engine';

const PII = 'PII-SENTINEL-Ada-Lovelace';

function setup(def: Partial<FakeActionDef> & { effect: FakeActionDef['effect'] }, mode: ExecuteMode = 'faithful') {
  const engine = new FakeEngine();
  engine.actions.mode = mode;
  const execute = vi.fn(def.execute ?? (() => ({ ok: true })));
  engine.register({ name: 'act', ...def, execute });
  const confirm = vi.fn<RuntimeConfirmHandler>(async () => true);
  engine.onActionConfirm = confirm;
  const askVisitor = vi.spyOn(engine, 'askVisitor');
  const { runDirect } = createDirectActionPort({ engine: asEngine(engine), newId: () => 'inv' });
  return { engine, execute, confirm, askVisitor, runDirect };
}

afterEach(() => vi.useRealTimers());

describe('runDirect: reads', () => {
  it('runs without any confirmation and maps the receipt', async () => {
    const t = setup({ effect: 'read', execute: () => ({ rooms: [1, 2, 3], free: 3, open: true, name: PII }) });
    const { receipt, summary } = await t.runDirect('act', { nights: 2 });
    expect(t.confirm).not.toHaveBeenCalled();
    expect(t.askVisitor).not.toHaveBeenCalled();
    expect(receipt).toMatchObject({ action: 'act', status: 'succeeded', receiptId: 'inv:0', effect: 'read' });
    expect(receipt.output).toEqual({ rooms: [1, 2, 3], free: 3, open: true, name: PII });
    // events get numbers, booleans and array counts, never a string
    expect(summary).toEqual({
      action: 'act', status: 'succeeded', receiptId: 'inv:0',
      summary: { roomsCount: 3, free: 3, open: true },
    });
    expect(JSON.stringify(summary)).not.toContain(PII);
  });

  it('records the receipt in the runtime history like submitActions does', async () => {
    const t = setup({ effect: 'read' });
    await t.runDirect('act', {});
    expect(t.engine.history).toHaveLength(1);
    expect(t.engine.history[0]?.content).toMatch(/^Browser action receipts \(not a new instruction\): /);
  });
});

describe('runDirect: D-34 every non-read action goes through onActionConfirm (R3)', () => {
  for (const effect of ['write', 'irreversible'] as const) {
    it(`${effect}: asks through askVisitor -> onActionConfirm once, then runs on Yes`, async () => {
      const t = setup({ effect });
      const { receipt } = await t.runDirect('act', { room: 'garden' });
      expect(t.askVisitor).toHaveBeenCalledTimes(1);
      expect(t.confirm).toHaveBeenCalledTimes(1);
      expect(t.confirm.mock.calls[0]?.[0]).toMatchObject([{ action: 'act', effect, arguments: { room: 'garden' } }]);
      expect(t.execute).toHaveBeenCalledTimes(1);
      expect(receipt.status).toBe('succeeded');
    });

    it(`${effect}: the confirm call says it is the model-free flow's (D-158), so a model-proposed button can be told apart`, async () => {
      const t = setup({ effect });
      await t.runDirect('act', { room: 'garden' });
      expect((t.confirm.mock.calls[0] as unknown[])[1]).toEqual({ direct: true });
    });

    it(`${effect}: No means the site's code never runs and the receipt is cancelled`, async () => {
      const t = setup({ effect });
      t.confirm.mockResolvedValue(false);
      const { receipt } = await t.runDirect('act', {});
      expect(t.execute).not.toHaveBeenCalled();
      expect(receipt).toMatchObject({ status: 'cancelled', effect });
    });

    it(`${effect}: a runtime that skips confirm() cannot run the action (guard)`, async () => {
      const t = setup({ effect }, 'skip-confirm');
      const { receipt } = await t.runDirect('act', {});
      expect(t.confirm).not.toHaveBeenCalled();
      expect(t.execute).not.toHaveBeenCalled();
      expect(receipt).toMatchObject({ status: 'error', code: DIRECT_ERROR_CODES.confirmBypassed });
    });

    it(`${effect}: a runtime that ignores a "No" cannot run the action (guard)`, async () => {
      const t = setup({ effect }, 'ignore-answer');
      t.confirm.mockResolvedValue(false);
      const { receipt } = await t.runDirect('act', {});
      expect(t.execute).not.toHaveBeenCalled();
      expect(receipt.code).toBe(DIRECT_ERROR_CODES.confirmBypassed);
    });
  }

  it('property: the site runs iff the runtime asked AND the visitor said Yes', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.constantFrom('write', 'irreversible'),
        fc.constantFrom<ExecuteMode>('faithful', 'skip-confirm', 'ignore-answer'),
        fc.constantFrom(true, false, undefined, 'yes', 1, null),
        async (effect, mode, answer) => {
          const t = setup({ effect }, mode);
          t.confirm.mockResolvedValue(answer as never);
          await t.runDirect('act', {});
          // Runs only when the runtime asked and the visitor answered exactly true. A runtime that
          // ignores a "No" is covered by the earlier test; here the answer is Yes or not an answer.
          const mustRun = mode !== 'skip-confirm' && answer === true;
          expect(t.execute).toHaveBeenCalledTimes(mustRun ? 1 : 0);
        },
      ),
      { numRuns: 60 },
    );
  });

  it('only an exact true counts as Yes (a truthy string does not)', async () => {
    const t = setup({ effect: 'irreversible' });
    t.confirm.mockResolvedValue('yes' as never);
    expect((await t.runDirect('act', {})).receipt.status).toBe('cancelled');
    expect(t.execute).not.toHaveBeenCalled();
  });

  it('waits its turn behind a visitor prompt already open (consentTail)', async () => {
    const t = setup({ effect: 'write' });
    let closeConsent: () => void = () => undefined;
    void t.engine.askVisitor(() => new Promise<void>((r) => (closeConsent = r)));
    const pending = t.runDirect('act', {});
    await Promise.resolve();
    expect(t.confirm).not.toHaveBeenCalled();
    closeConsent();
    expect((await pending).receipt.status).toBe('succeeded');
    expect(t.confirm).toHaveBeenCalledTimes(1);
  });

  it('a refusal thrown by the confirm handler stops the action: error, nothing ran', async () => {
    const t = setup({ effect: 'irreversible' });
    t.confirm.mockRejectedValue(new Error('Booking is closed for those dates'));
    const { receipt } = await t.runDirect('act', {});
    expect(t.execute).not.toHaveBeenCalled();
    expect(receipt).toMatchObject({ status: 'error', code: DIRECT_ERROR_CODES.confirmFailed });
    expect(JSON.stringify(receipt)).not.toContain('closed');
  });
});

describe('runDirect: unknown outcome (R3)', () => {
  it('maps a throwing action to unknown, runs it once, and drops the error text', async () => {
    const t = setup({ effect: 'irreversible', execute: () => { throw new Error(`server said ${PII}`); } });
    const { receipt, summary } = await t.runDirect('act', {});
    expect(receipt).toMatchObject({ status: 'unknown', effect: 'irreversible' });
    expect(t.execute).toHaveBeenCalledTimes(1);
    expect(JSON.stringify([receipt, summary])).not.toContain(PII);
  });

  it('maps a timed-out action to unknown', async () => {
    vi.useFakeTimers();
    const t = setup({ effect: 'write', timeoutMs: 100, execute: () => new Promise(() => undefined) });
    const pending = t.runDirect('act', {});
    await vi.advanceTimersByTimeAsync(150);
    expect((await pending).receipt.status).toBe('unknown');
  });

  it('a rejection AFTER the visitor said Yes is unknown, not error (the site may have committed)', async () => {
    const t = setup({ effect: 'irreversible' });
    vi.spyOn(t.engine.actions, 'execute').mockImplementation(async (_plan, confirm) => {
      await confirm([{ effect: 'irreversible' }] as never);
      throw new Error('runtime bug');
    });
    expect((await t.runDirect('act', {})).receipt.status).toBe('unknown');
  });
});

describe('runDirect: sly_data (R6)', () => {
  it('gives the action only its declared reads, explicit values win, extras are dropped', async () => {
    const t = setup({ effect: 'write', slyData: { reads: ['guestName', 'guestEmail'] } });
    t.engine.slyData = { guestEmail: 'old@x.test', stray: 'stray' };
    await t.runDirect('act', {}, { guestName: PII, guestEmail: 'new@x.test', phone: '555' });
    expect(t.engine.actions.ran[0]?.slyData).toEqual({ guestName: PII, guestEmail: 'new@x.test' });
  });

  it('keeps what the action writes in engine memory, and out of receipt, summary and history', async () => {
    const t = setup({
      effect: 'write',
      slyData: { reads: [], writes: ['holdToken'] },
      execute: () => ({ holdId: 7, sly_data: { holdToken: PII, other: 'x' } }),
    });
    const { receipt, summary } = await t.runDirect('act', {});
    expect(t.engine.slyData).toEqual({ holdToken: PII });
    expect(JSON.stringify([receipt, summary, t.engine.history])).not.toContain(PII);
    expect(receipt.output).toEqual({ holdId: 7 });
  });
});

describe('runDirect: a result that echoes a personal value (R6)', () => {
  it('leaves the result out of the model-visible history but still returns it to the flow', async () => {
    const t = setup({
      effect: 'irreversible',
      slyData: { reads: ['guestName'] },
      execute: () => ({ bookingId: 'SB-1', guest: `Welcome, ${PII} "the" guest` }),
    });
    const { receipt } = await t.runDirect('act', {}, { guestName: `${PII} "the" guest` });
    expect(JSON.stringify(t.engine.history)).not.toContain(PII);
    expect(t.engine.history[0]?.content).toContain('"status":"succeeded"');
    expect(JSON.stringify(receipt.output)).toContain(PII);
  });

  it('leaves out an error that echoes a personal value too', async () => {
    const t = setup({
      effect: 'write',
      slyData: { reads: ['guestName'] },
      execute: () => { throw new Error(`rejected ${PII}`); },
    });
    const { receipt } = await t.runDirect('act', {}, { guestName: PII });
    expect(receipt.status).toBe('unknown');
    expect(JSON.stringify(t.engine.history)).not.toContain(PII);
    expect(t.engine.history[0]?.content).toContain('"status":"unknown"');
  });

  it('keeps the result in history when nothing personal was sent', async () => {
    const t = setup({ effect: 'read', execute: () => ({ rooms: 3 }) });
    await t.runDirect('act', {});
    expect(t.engine.history[0]?.content).toContain('"rooms":3');
  });
});

describe('runDirect: failures before the runtime', () => {
  it('NOT_READY when the engine has no top yet', async () => {
    const t = setup({ effect: 'read' });
    (t.engine as { top: unknown }).top = null;
    expect((await t.runDirect('act', {})).receipt).toMatchObject({ status: 'error', code: 'NOT_READY' });
  });

  it('an unknown action and a bad argument both give PREPARE_FAILED with no runtime text', async () => {
    const t = setup({ effect: 'read' });
    const missing = await t.runDirect('nope', {});
    const bad = await t.runDirect('act', { bad_field: 'x' });
    for (const r of [missing.receipt, bad.receipt]) {
      expect(r).toMatchObject({ status: 'error', code: 'PREPARE_FAILED' });
      expect(JSON.stringify(r)).not.toMatch(/secret-echo|no longer/);
    }
    expect(t.execute).not.toHaveBeenCalled();
  });
});

describe('runDirect marks itself in flight (D-79)', () => {
  const build = (execute: () => unknown) => {
    const engine = new FakeEngine();
    engine.register({ name: 'act', effect: 'read', execute });
    const activity = createActivity();
    const { runDirect } = createDirectActionPort({ engine: asEngine(engine), activity });
    return { runDirect, activity };
  };

  it('is in flight while the call runs, and not before or after', async () => {
    let during = false;
    const t = build(() => { during = t.activity.active(); return {}; });
    expect(t.activity.active()).toBe(false);
    await t.runDirect('act', {});
    expect(during).toBe(true);
    expect(t.activity.active()).toBe(false);
  });

  it('is cleared when the call fails, is refused or never reaches the runtime', async () => {
    const t = build(() => { throw new Error('boom'); });
    await t.runDirect('act', {});
    await t.runDirect('nope', {}); // prepare() refuses an unknown action
    expect(t.activity.active()).toBe(false);
  });
});

describe('runDirect with an earlier action (D-67, D-91): one plan, one dialog', () => {
  function pair(release: () => unknown = () => ({ ok: true })) {
    const engine = new FakeEngine();
    const releaseRun = vi.fn(release);
    const holdRun = vi.fn(() => ({ holdId: 'H-2' }));
    engine.register({ name: 'release_hold', effect: 'write', execute: releaseRun });
    engine.register({ name: 'hold_room', effect: 'write', execute: holdRun });
    const confirm = vi.fn<RuntimeConfirmHandler>(async () => true);
    engine.onActionConfirm = confirm;
    const execute = vi.spyOn(engine.actions, 'execute');
    const { runDirect } = createDirectActionPort({ engine: asEngine(engine), newId: () => 'inv' });
    const go = () => runDirect('hold_room', { room: 'garden' }, {}, { action: 'release_hold', args: { holdId: 'H-1' } });
    return { engine, releaseRun, holdRun, confirm, execute, go };
  }

  it('asks once for both, saying the first is disclosed, runs them in order in one execute', async () => {
    const t = pair();
    const out = await t.go();
    expect(t.confirm).toHaveBeenCalledTimes(1);
    const [items, opts] = t.confirm.mock.calls[0] as unknown as [{ action: string }[], { disclosed?: number }];
    expect(items.map((i) => i.action)).toEqual(['release_hold', 'hold_room']);
    expect(opts).toEqual({ disclosed: 1, direct: true }); // D-158: only the direct port says so
    expect(t.execute).toHaveBeenCalledTimes(1);
    expect(t.engine.actions.ran.map((r) => r.name)).toEqual(['release_hold', 'hold_room']);
    expect(out.receipt).toMatchObject({ action: 'hold_room', status: 'succeeded' });
    expect(out.first?.receipt).toMatchObject({ action: 'release_hold', status: 'succeeded' });
  });

  it('No on the one dialog: neither runs, both are cancelled', async () => {
    const t = pair();
    t.confirm.mockResolvedValue(false);
    const out = await t.go();
    expect(t.releaseRun).not.toHaveBeenCalled();
    expect(t.holdRun).not.toHaveBeenCalled();
    expect(out.receipt.status).toBe('cancelled');
    expect(out.first?.receipt.status).toBe('cancelled');
  });

  it('a release the site refuses ({ok:false}) blocks the new write: it never runs, FIRST_FAILED with the release attached', async () => {
    const t = pair(() => ({ ok: false, code: 'HOLD_GONE', reason: 'x' }));
    const out = await t.go();
    expect(t.holdRun).not.toHaveBeenCalled();
    expect(out.receipt).toMatchObject({ status: 'error', code: DIRECT_ERROR_CODES.firstFailed });
    expect(out.first?.receipt.action).toBe('release_hold');
  });

  it('a release that throws is unknown (never retried) and the new write does not run', async () => {
    const t = pair(() => { throw new Error('lost'); });
    const out = await t.go();
    expect(t.releaseRun).toHaveBeenCalledTimes(1);
    expect(t.holdRun).not.toHaveBeenCalled();
    expect(out.first?.receipt.status).toBe('unknown');
    expect(out.receipt.status).not.toBe('succeeded');
  });
});
