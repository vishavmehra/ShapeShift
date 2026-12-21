// Plumbing shared by the visitor-prompt ports (confirm, consent) and the turn port.

export const TIMED_OUT: unique symbol = Symbol('timed-out');

/**
 * Settles with `TIMED_OUT` after `ms`. No `ms` means no timer: a visitor's reading time is theirs
 * (WCAG 2.2.1), and the runtime pauses its own 90 s clock while a prompt is open (engine.js:167).
 */
export function withTimeout<T>(p: Promise<T>, ms: number | undefined): Promise<T | typeof TIMED_OUT> {
  if (ms === undefined) return p;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => resolve(TIMED_OUT), ms);
    p.then(
      (v) => {
        clearTimeout(timer);
        resolve(v);
      },
      (e: unknown) => {
        clearTimeout(timer);
        reject(e);
      },
    );
  });
}

/**
 * Counts open visitor prompts so the turn port does not call a peer "silent" while the visitor is
 * reading a consent card. The runtime has no hook for this: it is our own count.
 */
export interface AskGauge {
  track<T>(ask: () => Promise<T>): Promise<T>;
  busy(): boolean;
}
export function createAskGauge(): AskGauge {
  let open = 0;
  return {
    async track(ask) {
      open += 1;
      try {
        return await ask();
      } finally {
        open -= 1;
      }
    },
    busy: () => open > 0,
  };
}
