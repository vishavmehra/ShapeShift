// Runs one small job when the page is idle (T-535, performance.md 3.2). `requestIdleCallback` where the browser has it; a plain timer where it does not
// (Safari). One job waits at a time: a newer one replaces it, and `cancel` drops it (a new screen, or a stop). It never touches the network or a model.
// VERIFY IN BROWSER: `requestIdleCallback` is missing in WebKit, so the timer path is the one Safari takes (the host object is injected for tests).
export interface IdleHost {
  readonly requestIdleCallback?: (run: () => void) => number;
  readonly cancelIdleCallback?: (id: number) => void;
  readonly setTimeout: (run: () => void, ms: number) => unknown;
  readonly clearTimeout: (id: unknown) => void;
}

export interface IdleWarm {
  /** Runs `job` once, when idle. Any job still waiting is dropped first. */
  schedule(job: () => void): void;
  /** Drops the job that waits, if any. */
  cancel(): void;
}

export function createIdleWarm(host: IdleHost = globalThis as unknown as IdleHost): IdleWarm {
  let drop: (() => void) | null = null;
  const cancel = (): void => {
    drop?.();
    drop = null;
  };
  return {
    cancel,
    schedule(job) {
      cancel();
      const run = (): void => {
        drop = null;
        job();
      };
      if (host.requestIdleCallback !== undefined) {
        const id = host.requestIdleCallback(run);
        drop = () => host.cancelIdleCallback?.(id);
      } else {
        const id = host.setTimeout(run, 0); // no number to tune: it runs as soon as the screen's own task is done
        drop = () => host.clearTimeout(id);
      }
    },
  };
}
