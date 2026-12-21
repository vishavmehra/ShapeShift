// D-47: exactly one confirmation dialog per write or irreversible action, with and without
// SHAPESHIFT attached. The site here is a generic stand-in with the same shape as the hotel's
// (an approval ledger, a gate it asks through, and a check inside the action's execute); nothing
// in core knows the hotel. The hotel's own gate is tested in sites/hotel/test/shapeshift-handoff.test.mjs.
import { describe, expect, it, vi } from 'vitest';
import { attachRuntime } from '../../src/boot';
import type { RuntimeConfirmItem, RuntimeConfirmHandler } from '../../src/types/presenter';
import { FakeEngine, FakeTrace } from './fake-engine';
import { FakeHost, reviewTable, testCopy } from './fake-dialog';

const ARGS = { room: 'garden', nights: 2 };

/** A site that asks before a write runs, unless the approval was already recorded (the hotel's pattern). */
function makeSite(engine: FakeEngine, o: { clearAfterEach?: boolean; refuseUndo?: boolean } = {}) {
  const entries: string[] = [];
  const ledger = {
    note: (items: readonly RuntimeConfirmItem[]) => {
      for (const i of items) if (i.effect === 'write') entries.push(`${i.action} ${JSON.stringify(i.arguments)}`);
    },
    take: (action: string, args: unknown) => {
      const at = entries.indexOf(`${action} ${JSON.stringify(args)}`);
      if (at < 0) return false;
      entries.splice(at, 1);
      return true;
    },
    get size() { return entries.length; },
  };
  const siteDialog = vi.fn(async () => true);
  const gate = { askWrite: siteDialog as (item: RuntimeConfirmItem) => Promise<boolean>, approved: ledger.note };
  const held = vi.fn();
  /** The hotel's pattern: check the ledger, else ask; with `clearAfterEach` every call then wipes the ledger (S3-7). */
  const gated = (name: string, run: (args: Record<string, never>) => unknown) => async (args: Record<string, never>) => {
    try {
      if (!ledger.take(name, args)) {
        const item: RuntimeConfirmItem = { action: name, description: 'd', origin: 'https://hotel.test', effect: 'write', arguments: args };
        if (!(await gate.askWrite(item))) return { ok: false, code: 'DECLINED' };
      }
      return run(args);
    } finally {
      if (o.clearAfterEach) entries.length = 0;
    }
  };
  const ref = engine.register({ name: 'hold_room', effect: 'write', execute: gated('hold_room', () => (held(), { holdId: 'H-1' })) });
  engine.register({ name: 'release_hold', effect: 'write', execute: gated('release_hold', () => (o.refuseUndo ? { ok: false, code: 'HOLD_GONE' } : { ok: true })) });
  engine.register({ name: 'book_room', effect: 'irreversible', execute: () => ({ bookingId: 'SB-1' }) });
  // The runner runs a model-tool write with `async () => true` (runner.js:551-552).
  const asModelTool = () =>
    engine.actions.execute(engine.actions.prepare({ kind: 'action', action: ref, arguments: ARGS } as never), (async () => true) as never, 'tool');
  return { ledger, gate, siteDialog, held, asModelTool };
}

function attached(over: { onConfirmed?: 'gate' | 'throws' | 'none'; clearAfterEach?: boolean; refuseUndo?: boolean } = {}) {
  const engine = new FakeEngine();
  const runtimeConfirm = vi.fn<RuntimeConfirmHandler>(async () => true); // the site's own review, installed by the page
  engine.onActionConfirm = runtimeConfirm;
  const site = makeSite(engine, { clearAfterEach: over.clearAfterEach === true, refuseUndo: over.refuseUndo === true });
  const host = new FakeHost();
  const mode = over.onConfirmed ?? 'gate';
  const ports = attachRuntime({ engine, trace: new FakeTrace() }, {
    copy: testCopy(), dialogHost: () => host, reviewDetails: reviewTable,
    untrackedTurns: true, // model-tool writes here run outside a tracked turn; turn tracking is in boot.test.ts
    ...(mode === 'gate' ? { onConfirmed: site.gate.approved } : {}),
    ...(mode === 'throws' ? { onConfirmed: () => { throw new Error('ledger down'); } } : {}),
  });
  if (ports.confirmWrite) site.gate.askWrite = ports.confirmWrite;
  return { engine, site, host, ports, runtimeConfirm };
}

describe('without SHAPESHIFT attached: the site\'s own dialog asks, once', () => {
  it('a model-tool write shows exactly one dialog', async () => {
    const engine = new FakeEngine();
    const site = makeSite(engine);
    const receipts = await site.asModelTool();
    expect(site.siteDialog).toHaveBeenCalledTimes(1);
    expect(receipts?.[0]?.status).toBe('succeeded');
    expect(site.held).toHaveBeenCalledTimes(1);
  });

  it('declined: nothing is held', async () => {
    const engine = new FakeEngine();
    const site = makeSite(engine);
    site.siteDialog.mockResolvedValue(false);
    await site.asModelTool();
    expect(site.held).not.toHaveBeenCalled();
  });
});

describe('attached without a dialog of ours', () => {
  it('has no confirmWrite, so the site keeps asking itself and nothing is double-noted', async () => {
    const engine = new FakeEngine();
    engine.onActionConfirm = async () => true;
    const site = makeSite(engine);
    const ports = attachRuntime({ engine, trace: {} }, { onConfirmed: site.gate.approved });
    expect(ports.confirmWrite).toBeUndefined();
    await site.asModelTool();
    expect(site.siteDialog).toHaveBeenCalledTimes(1);
    expect(site.ledger.size).toBe(0);
  });
});

describe('with SHAPESHIFT attached: ours is the only dialog', () => {
  it('a tap on a write: one SHAPESHIFT dialog, the site\'s gate never asks', async () => {
    const t = attached();
    const out = await t.ports.runDirect('hold_room', ARGS);
    expect(t.host.requests).toHaveLength(1);
    expect(t.site.siteDialog).not.toHaveBeenCalled();
    expect(t.runtimeConfirm).not.toHaveBeenCalled();
    expect(out.receipt).toMatchObject({ status: 'succeeded', output: { holdId: 'H-1' } });
  });

  it('a model-tool write: the site asks through ours, so still exactly one dialog', async () => {
    const t = attached();
    const receipts = await t.site.asModelTool();
    expect(t.host.requests).toHaveLength(1);
    expect(t.site.siteDialog).not.toHaveBeenCalled();
    expect(receipts?.[0]?.status).toBe('succeeded');
    expect(t.site.held).toHaveBeenCalledTimes(1);
  });

  it('an irreversible action: one dialog (the runtime confirms it, the site does not ask)', async () => {
    const t = attached();
    const out = await t.ports.runDirect('book_room', {});
    expect(t.host.requests).toHaveLength(1);
    expect(t.site.siteDialog).not.toHaveBeenCalled();
    expect(out.receipt.status).toBe('succeeded');
  });

  it('No on our dialog: nothing runs, and the site does not ask in its place', async () => {
    const t = attached();
    t.host.answer = 'decline';
    expect((await t.ports.runDirect('hold_room', ARGS)).receipt.status).toBe('cancelled');
    expect(t.site.held).not.toHaveBeenCalled();
    expect(t.site.siteDialog).not.toHaveBeenCalled();
    expect(t.host.requests).toHaveLength(1);
  });

  it('No on the model-tool path: the site gets false and holds nothing', async () => {
    const t = attached();
    t.host.answer = 'decline';
    await t.site.asModelTool();
    expect(t.site.held).not.toHaveBeenCalled();
    expect(t.host.requests).toHaveLength(1);
  });

  it('an approval is good for one call: the next tap asks again', async () => {
    const t = attached();
    await t.ports.runDirect('hold_room', ARGS);
    expect(t.site.ledger.size).toBe(0);
    await t.ports.runDirect('hold_room', ARGS);
    expect(t.host.requests).toHaveLength(2);
    expect(t.site.siteDialog).not.toHaveBeenCalled();
  });

  it('confirmWrite does not leave an approval behind for the next model-tool write', async () => {
    const t = attached();
    await t.site.asModelTool();
    expect(t.site.ledger.size).toBe(0);
    await t.site.asModelTool();
    expect(t.host.requests).toHaveLength(2); // asked again, not waved through
  });

  it('onConfirmed gets the items the visitor accepted, once', async () => {
    const engine = new FakeEngine();
    makeSite(engine);
    const onConfirmed = vi.fn();
    const host = new FakeHost();
    const ports = attachRuntime({ engine, trace: {} }, { copy: testCopy(), dialogHost: () => host, reviewDetails: reviewTable, onConfirmed });
    await ports.runDirect('hold_room', ARGS);
    expect(onConfirmed).toHaveBeenCalledTimes(1);
    expect(onConfirmed.mock.calls[0]?.[0]).toMatchObject([{ action: 'hold_room', effect: 'write', arguments: ARGS }]);
    host.answer = 'decline';
    await ports.runDirect('hold_room', ARGS);
    expect(onConfirmed).toHaveBeenCalledTimes(1); // not on a No
  });

  it('a site hook that throws does not stop the visitor\'s Yes; the site just asks itself', async () => {
    const t = attached({ onConfirmed: 'throws' });
    const out = await t.ports.runDirect('hold_room', ARGS);
    expect(out.receipt.status).toBe('succeeded');
    expect(t.site.siteDialog).not.toHaveBeenCalled(); // gate.askWrite is confirmWrite: our second dialog
    expect(t.host.requests).toHaveLength(2);
  });

  it('without the hook the site would ask twice (why D-47 needs it)', async () => {
    const t = attached({ onConfirmed: 'none' });
    await t.ports.runDirect('hold_room', ARGS);
    expect(t.host.requests).toHaveLength(2);
  });

  it('detach closes an open dialog and puts the runtime\'s handler back', async () => {
    const t = attached();
    t.ports.detach();
    expect(t.host.dismissed).toBe(1);
    expect(t.engine.onActionConfirm).toBe(t.runtimeConfirm);
  });
});

describe('an undo first, then the new write (D-67, D-91): one dialog for the one tap', () => {
  const UNDO = { action: 'release_hold', args: { holdId: 'H-1' } } as const;

  it('the undo wipes the ledger when it finishes (the hotel does); the new write still finds its approval', async () => {
    const t = attached({ clearAfterEach: true });
    const out = await t.ports.runDirect('hold_room', ARGS, {}, UNDO);
    expect(t.host.requests).toHaveLength(1);
    expect(t.site.siteDialog).not.toHaveBeenCalled();
    expect(out.first?.receipt.status).toBe('succeeded');
    expect(out.receipt).toMatchObject({ status: 'succeeded', output: { holdId: 'H-1' } });
    expect(t.site.ledger.size).toBe(0);
  });

  it('a site that keeps the ledger across the plan also gets one dialog, and nothing is left over', async () => {
    const t = attached();
    await t.ports.runDirect('hold_room', ARGS, {}, UNDO);
    expect(t.host.requests).toHaveLength(1);
    expect(t.site.siteDialog).not.toHaveBeenCalled();
    expect(t.site.ledger.size).toBe(0); // each approval was noted once, just before its own item ran
  });

  it('onConfirmed gets one item per call, each noted just before that item runs', async () => {
    const engine = new FakeEngine();
    makeSite(engine);
    const noted: { action: string; ranBefore: number }[] = [];
    const onConfirmed = (items: readonly RuntimeConfirmItem[]) => {
      for (const i of items) noted.push({ action: i.action, ranBefore: engine.actions.ran.length });
    };
    const ports = attachRuntime({ engine, trace: {} }, { copy: testCopy(), dialogHost: () => new FakeHost(), reviewDetails: reviewTable, onConfirmed });
    await ports.runDirect('hold_room', ARGS, {}, UNDO);
    expect(noted).toEqual([{ action: 'release_hold', ranBefore: 0 }, { action: 'hold_room', ranBefore: 1 }]);
  });

  it('No on the one dialog: neither runs, no approval is noted', async () => {
    const t = attached({ clearAfterEach: true });
    t.host.answer = 'decline';
    await t.ports.runDirect('hold_room', ARGS, {}, UNDO);
    expect(t.host.requests).toHaveLength(1);
    expect(t.site.held).not.toHaveBeenCalled();
    expect(t.site.ledger.size).toBe(0);
  });

  it('a refused undo blocks the new write and leaves no approval for it behind', async () => {
    const t = attached({ clearAfterEach: true, refuseUndo: true });
    const out = await t.ports.runDirect('hold_room', ARGS, {}, UNDO);
    expect(t.site.held).not.toHaveBeenCalled();
    expect(out.receipt.code).toBe('FIRST_FAILED');
    expect(t.host.requests).toHaveLength(1);
    expect(t.site.ledger.size).toBe(0);
  });
});
