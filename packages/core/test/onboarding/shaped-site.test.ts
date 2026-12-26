import { describe, expect, it, vi } from 'vitest';
import { createShapedSite, type RunningShell } from '../../src/onboarding/shaped-site';
import type { NeedsMap } from '../../src/types';

function rig(opts: { failStart?: boolean } = {}) {
  const log: string[] = [];
  const shells: RunningShell[] = [];
  let startGate: (() => void) | null = null;
  const start = vi.fn(async (mode: string, needs: NeedsMap) => {
    log.push(`start:${mode}:${Object.keys(needs).length}`);
    if (startGate !== null) await new Promise<void>((resolve) => void (startGate = resolve));
    if (opts.failStart === true) throw new Error('could not start');
    const shell: RunningShell = {
      setMode: async (m, n) => void log.push(`setMode:${m}:${Object.keys(n).length}`),
      stop: () => void log.push('stop'),
    };
    shells.push(shell);
    return shell;
  });
  const site = createShapedSite({ start, hide: () => void log.push('hide'), focusHeading: () => void log.push('focus') });
  return { site, start, log, shells, hold: () => void (startGate = () => undefined), open: () => startGate?.() };
}

const needs = { 'motor.pointer': { value: { a: 1, b: 2, errorRate: 0 }, src: 'measured' } } as unknown as NeedsMap;

describe('createShapedSite', () => {
  it('starts the shell on the first show, in the look asked for, and changes it on later shows', async () => {
    const r = rig();
    expect(r.start).not.toHaveBeenCalled(); // nothing loads until the visitor opts in
    await r.site.show('large-simple');
    await r.site.show('one-step', needs);
    expect(r.log).toEqual(['start:large-simple:0', 'setMode:one-step:1']);
    expect(r.start).toHaveBeenCalledOnce();
  });

  it('two shows at once start the shell once, and the second still gets its look', async () => {
    const r = rig();
    r.hold();
    const first = r.site.show('lean');
    const second = r.site.show('one-step');
    await Promise.resolve();
    r.open();
    await Promise.all([first, second]);
    expect(r.start).toHaveBeenCalledOnce();
    expect(r.log.at(-1)).toBe('setMode:one-step:0');
  });

  it('a start that fails rejects (the Controller fails open) and the next show tries again', async () => {
    const r = rig({ failStart: true });
    await expect(r.site.show('lean')).rejects.toThrow('could not start');
    await expect(r.site.show('lean')).rejects.toThrow('could not start');
    expect(r.start).toHaveBeenCalledTimes(2);
  });

  it('hide and focusHeading go straight to the site', () => {
    const r = rig();
    r.site.hide();
    r.site.focusHeading?.();
    expect(r.log).toEqual(['hide', 'focus']);
  });

  it('release stops the shell, and the next show starts a new one', async () => {
    const r = rig();
    await r.site.show('lean');
    r.site.release();
    await r.site.show('lean');
    expect(r.log).toEqual(['start:lean:0', 'stop', 'start:lean:0']);
  });

  it('a shell that finishes starting after release is stopped, not kept', async () => {
    const r = rig();
    r.hold();
    const shown = r.site.show('lean');
    await Promise.resolve();
    r.site.release();
    r.open();
    await expect(shown).rejects.toThrow('released while starting');
    expect(r.log).toEqual(['start:lean:0', 'stop']);
  });
});
