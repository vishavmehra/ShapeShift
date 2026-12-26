/** Sandbox logic with a fake port. The real iframe + axe path is proven in sandbox.pw.ts. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AnalyticFacts } from '../../src/audit/analytic';
import type { AxeResultsLike } from '../../src/audit/axe-runner';
import { auditInSandbox } from '../../src/audit/sandbox';
import type { AuditFrame, SandboxPort, SandboxRequest } from '../../src/audit/sandbox';
import { AUDIT_BUDGET_MS } from '../../src/config/thresholds';

const cleanFacts: AnalyticFacts = {
  controls: [{ name: 'Go', width: 80, height: 80 }],
  headings: [1],
  liveRegions: 0,
  positiveTabIndex: 0,
};
const cleanAxe: AxeResultsLike = { violations: [], incomplete: [], passes: [{}], testEngine: { version: '4.14.1' } };

function fake(over: Partial<SandboxPort> = {}) {
  let clock = 0;
  const log = { opened: 0, destroyed: 0 };
  const port: SandboxPort = {
    open: async () => {
      log.opened += 1;
      return { document: {} as Document, root: {} as HTMLElement, destroy: () => void (log.destroyed += 1) } satisfies AuditFrame;
    },
    runAxe: async () => cleanAxe,
    facts: () => cleanFacts,
    now: () => (clock += 10),
    ...over,
  };
  return { port, log };
}
const req = (over: Partial<SandboxRequest> = {}): SandboxRequest => ({
  lang: 'en-IN', dir: 'ltr', viewport: { width: 390, height: 844 },
  tokens: () => undefined, populate: () => undefined, timeoutMs: 1_000, minTargetPx: 64, ...over,
});

describe('auditInSandbox', () => {
  it('passes a clean screen, destroys the frame, reports the axe version', async () => {
    const { port, log } = fake();
    const o = await auditInSandbox(port, req());
    expect(o.result).toBe('pass');
    expect(o.checks).toEqual({ axe: { violations: 0, incomplete: 0, rulesVersion: '4.14.1' }, analytic: 'pass' });
    expect(log).toEqual({ opened: 1, destroyed: 1 });
    expect(o.overBudget).toBe(o.elapsedMs > AUDIT_BUDGET_MS);
  });

  it('puts the visitor\'s tokens on the frame root before the screen is drawn (a11y S2)', async () => {
    const { port } = fake();
    const order: string[] = [];
    const root = {} as HTMLElement;
    const withRoot = { ...port, open: async () => ({ document: {} as Document, root, destroy: () => undefined }) satisfies AuditFrame };
    const o = await auditInSandbox(withRoot, req({
      tokens: (r) => order.push(r === root ? 'tokens' : 'wrong root'),
      populate: () => void order.push('populate'),
    }));
    expect(order).toEqual(['tokens', 'populate']);
    expect(o.result).toBe('pass');
  });

  it('fails closed, destroying the frame, when the tokens cannot be applied', async () => {
    const { port, log } = fake();
    const populate = vi.fn();
    const o = await auditInSandbox(port, req({ tokens: () => { throw new Error('no tokens: SECRET'); }, populate }));
    expect(o.result).toBe('fail');
    expect(o.rules).toEqual(['error']);
    expect(JSON.stringify(o)).not.toContain('SECRET');
    expect(populate).not.toHaveBeenCalled();
    expect(log.destroyed).toBe(1);
  });

  it('fails on an axe violation and names the rule', async () => {
    const { port } = fake({ runAxe: async () => ({ ...cleanAxe, violations: [{ id: 'button-name' }] }) });
    const o = await auditInSandbox(port, req());
    expect(o.result).toBe('fail');
    expect(o.rules).toContain('button-name');
  });

  it('fails on axe "incomplete"', async () => {
    const { port } = fake({ runAxe: async () => ({ ...cleanAxe, incomplete: [{ id: 'color-contrast' }] }) });
    const o = await auditInSandbox(port, req());
    expect(o.result).toBe('fail');
    expect(o.checks.axe.incomplete).toBe(1);
  });

  it('fails on an analytic rule even when axe is clean', async () => {
    const { port } = fake({ facts: () => ({ ...cleanFacts, controls: [{ name: 'Go', width: 30, height: 30 }] }) });
    const o = await auditInSandbox(port, req());
    expect(o.result).toBe('fail');
    expect(o.checks.analytic).toBe('fail');
    expect(o.rules).toContain('target-size');
  });

  it('uses the mode target size as the analytic floor', async () => {
    const { port } = fake();
    expect((await auditInSandbox(port, req({ minTargetPx: 80 }))).result).toBe('pass');
    expect((await auditInSandbox(port, req({ minTargetPx: 81 }))).result).toBe('fail');
  });

  it('fails closed, and still destroys the frame, when populate throws', async () => {
    const { port, log } = fake();
    const o = await auditInSandbox(port, req({ populate: () => { throw new Error('boom: SECRET'); } }));
    expect(o.result).toBe('fail');
    expect(o.rules).toEqual(['error']);
    expect(JSON.stringify(o)).not.toContain('SECRET');
    expect(log.destroyed).toBe(1);
  });

  it('fails closed when axe throws or the frame cannot open', async () => {
    const a = await auditInSandbox(fake({ runAxe: async () => { throw new Error('x'); } }).port, req());
    const b = await auditInSandbox(fake({ open: async () => { throw new Error('x'); } }).port, req());
    expect([a.result, b.result]).toEqual(['fail', 'fail']);
  });

  describe('a kept frame (NEW-12)', () => {
    /** A port whose frames can be discarded; counts what happened to them. */
    function keeping(over: Partial<SandboxPort> = {}) {
      const log = { destroyed: 0, discarded: 0, order: [] as string[] };
      const frame: AuditFrame = {
        document: {} as Document,
        root: {} as HTMLElement,
        destroy: () => void (log.destroyed += 1),
        discard: () => void (log.discarded += 1),
      };
      const { port } = fake({ open: async () => (log.order.push('open'), frame), ...over });
      return { port, log };
    }

    it('a verdict, pass or fail, keeps the frame: destroy, not discard', async () => {
      const { port, log } = keeping();
      await auditInSandbox(port, req());
      const failing = keeping({ runAxe: async () => ({ ...cleanAxe, violations: [{ id: 'button-name' }] }) });
      expect((await auditInSandbox(failing.port, req())).result).toBe('fail');
      expect([log.destroyed, log.discarded, failing.log.destroyed, failing.log.discarded]).toEqual([1, 0, 1, 0]);
    });

    it('an error in populate or axe discards the frame', async () => {
      const a = keeping();
      await auditInSandbox(a.port, req({ populate: () => { throw new Error('x'); } }));
      const b = keeping({ runAxe: async () => { throw new Error('x'); } });
      await auditInSandbox(b.port, req());
      expect([a.log.discarded, a.log.destroyed, b.log.discarded, b.log.destroyed]).toEqual([1, 0, 1, 0]);
    });

    it('a frame without discard falls back to destroy', async () => {
      const { port, log } = fake({ runAxe: async () => { throw new Error('x'); } });
      await auditInSandbox(port, req());
      expect(log.destroyed).toBe(1);
    });

    it('waits for a warm-up in flight before it opens, and the wait is not counted against the audit stop', async () => {
      vi.useFakeTimers();
      try {
        let warmed = false;
        const { port, log } = keeping({ whenWarm: () => new Promise<void>((r) => setTimeout(() => { warmed = true; r(); }, 5_000)) });
        const opened = vi.fn(() => expect(warmed).toBe(true));
        const open = port.open.bind(port);
        const spy: SandboxPort = { ...port, open: async (spec) => (opened(), open(spec)) };
        const pending = auditInSandbox(spy, req({ timeoutMs: 1_000 }));
        await vi.advanceTimersByTimeAsync(5_001);
        const o = await pending;
        expect(o.result).toBe('pass'); // five times the stop, and no timeout
        expect(opened).toHaveBeenCalledTimes(1);
        expect(log.order).toEqual(['open']);
      } finally {
        vi.useRealTimers();
      }
    });

    it('a hung screen still stops at its own timeout when the frame is kept, and the frame is discarded', async () => {
      vi.useFakeTimers();
      try {
        const { port, log } = keeping({ runAxe: () => new Promise(() => undefined), whenWarm: async () => undefined });
        const pending = auditInSandbox(port, req({ timeoutMs: 500 }));
        await vi.advanceTimersByTimeAsync(501);
        expect((await pending).rules).toEqual(['timeout']);
        expect([log.discarded, log.destroyed]).toEqual([1, 0]);
      } finally {
        vi.useRealTimers();
      }
    });
  });

  describe('timeouts', () => {
    beforeEach(() => vi.useFakeTimers());
    afterEach(() => vi.useRealTimers());

    it('a hung axe run fails with "timeout" and the frame is destroyed', async () => {
      const { port, log } = fake({ runAxe: () => new Promise(() => undefined) });
      const pending = auditInSandbox(port, req({ timeoutMs: 500 }));
      await vi.advanceTimersByTimeAsync(501);
      const o = await pending;
      expect(o.result).toBe('fail');
      expect(o.rules).toEqual(['timeout']);
      expect(log.destroyed).toBe(1);
    });

    it('a frame that opens after the timeout is destroyed on arrival (no leak)', async () => {
      let release: (f: AuditFrame) => void = () => undefined;
      let destroyed = 0;
      const frame: AuditFrame = { document: {} as Document, root: {} as HTMLElement, destroy: () => void (destroyed += 1) };
      const { port } = fake({ open: () => new Promise((r) => (release = r)) });
      const pending = auditInSandbox(port, req({ timeoutMs: 100 }));
      await vi.advanceTimersByTimeAsync(101);
      expect((await pending).rules).toEqual(['timeout']);
      release(frame);
      await vi.advanceTimersByTimeAsync(0);
      expect(destroyed).toBe(1);
    });
  });
});
