import { describe, expect, it } from 'vitest';
import { KIOSK_IDLE_MS, KIOSK_WARN_MS } from '../../src/config/thresholds';
import { createKioskWatch, type KioskTimers } from '../../src/controller/kiosk';

/** A clock the test turns by hand. */
function clock(): KioskTimers & { advance(ms: number): void; pending(): number } {
  let now = 0;
  let next = 1;
  const timers = new Map<number, { at: number; run: () => void }>();
  return {
    set(run, ms) {
      timers.set(next, { at: now + ms, run });
      return next++;
    },
    clear(handle) {
      timers.delete(handle as number);
    },
    advance(ms) {
      const to = now + ms;
      for (;;) {
        const due = [...timers.entries()].filter(([, t]) => t.at <= to).sort((a, b) => a[1].at - b[1].at)[0];
        if (due === undefined) break;
        now = due[1].at;
        timers.delete(due[0]);
        due[1].run();
      }
      now = to;
    },
    pending: () => timers.size,
  };
}

function rig(hasSettings = true) {
  const timers = clock();
  const log: string[] = [];
  const watch = createKioskWatch({
    timers,
    hasSettings: () => hasSettings,
    warn: () => void log.push('warn'),
    keep: () => void log.push('keep'),
    expire: () => void log.push('expire'),
  });
  return { timers, log, watch };
}

describe('shared-computer mode clock (WCAG 2.2.1)', () => {
  it('warns after the idle time, and gives at least 20 s before it clears anything', () => {
    expect(KIOSK_WARN_MS).toBeGreaterThanOrEqual(20_000);
    const r = rig();
    r.timers.advance(KIOSK_IDLE_MS - 1);
    expect(r.log).toEqual([]);
    r.timers.advance(1);
    expect(r.log).toEqual(['warn']);
    r.timers.advance(KIOSK_WARN_MS - 1);
    expect(r.log).toEqual(['warn']);
    r.timers.advance(1);
    expect(r.log).toEqual(['warn', 'expire']);
  });

  it('any activity restarts the idle time', () => {
    const r = rig();
    r.timers.advance(KIOSK_IDLE_MS - 1000);
    r.watch.touch();
    r.timers.advance(KIOSK_IDLE_MS - 1000);
    expect(r.log).toEqual([]);
  });

  it('activity during the warning keeps the settings and starts over', () => {
    const r = rig();
    r.timers.advance(KIOSK_IDLE_MS);
    r.timers.advance(KIOSK_WARN_MS / 2);
    r.watch.touch();
    expect(r.log).toEqual(['warn', 'keep']);
    r.timers.advance(KIOSK_WARN_MS * 2);
    expect(r.log).toEqual(['warn', 'keep']); // the old countdown is gone
    r.timers.advance(KIOSK_IDLE_MS - KIOSK_WARN_MS * 2); // a full idle time since the press
    expect(r.log).toEqual(['warn', 'keep', 'warn']);
  });

  it('with nothing saved it says nothing and keeps waiting', () => {
    const r = rig(false);
    r.timers.advance(KIOSK_IDLE_MS * 3);
    expect(r.log).toEqual([]);
    expect(r.timers.pending()).toBe(1);
  });

  it('stop cancels everything', () => {
    const r = rig();
    r.watch.stop();
    r.timers.advance(KIOSK_IDLE_MS * 3);
    r.watch.touch();
    expect(r.log).toEqual([]);
    expect(r.timers.pending()).toBe(0);
  });
});
