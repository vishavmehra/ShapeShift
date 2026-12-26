// Shared-computer (kiosk) mode's clock (privacy.md §7, WCAG 2.2.1). Pure apart from the timers it is handed.
//
// The next person at a shared screen must not inherit the last one's settings. So when nobody has pressed
// a key, tapped or moved focus for KIOSK_IDLE_MS, the page says so and starts a countdown of KIOSK_WARN_MS;
// any activity during it keeps the settings (the visitor can extend with one press, at least 20 s to do it);
// at the end, `expire` forgets everything. Nothing here reads a profile or the page.
import { KIOSK_IDLE_MS, KIOSK_WARN_MS } from '../config/thresholds';

export interface KioskTimers {
  set(run: () => void, ms: number): unknown;
  clear(handle: unknown): void;
}

export interface KioskDeps {
  readonly timers: KioskTimers;
  /** Whether there is anything to clear; with nothing saved the clock just keeps waiting. */
  readonly hasSettings: () => boolean;
  /** Idle too long: tell the visitor, and how to keep their settings. */
  readonly warn: () => void;
  /** Activity during the warning: the warning no longer applies. */
  readonly keep: () => void;
  /** The warning ran out: forget everything. */
  readonly expire: () => void;
  readonly idleMs?: number;
  readonly warnMs?: number;
}

export interface KioskWatch {
  /** Call on every press, key and focus change. */
  touch(): void;
  stop(): void;
}

export function createKioskWatch(deps: KioskDeps): KioskWatch {
  const idleMs = deps.idleMs ?? KIOSK_IDLE_MS;
  const warnMs = deps.warnMs ?? KIOSK_WARN_MS;
  let handle: unknown = null;
  let warning = false;
  let stopped = false;

  const cancel = (): void => {
    if (handle !== null) deps.timers.clear(handle);
    handle = null;
  };
  const wait = (): void => {
    cancel();
    handle = deps.timers.set(idle, idleMs);
  };
  function idle(): void {
    handle = null;
    if (stopped) return;
    if (!deps.hasSettings()) return wait();
    warning = true;
    deps.warn();
    handle = deps.timers.set(() => {
      handle = null;
      warning = false;
      if (!stopped) deps.expire();
      if (!stopped) wait();
    }, warnMs);
  }

  wait();
  return {
    touch() {
      if (stopped) return;
      if (warning) {
        warning = false;
        deps.keep();
      }
      wait();
    },
    stop() {
      stopped = true;
      cancel();
    },
  };
}
