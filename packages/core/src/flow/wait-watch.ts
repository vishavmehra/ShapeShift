// The two waiting notices while an action has no answer yet (design-doc §18 "Slow", flow.md S-11). PURE apart from
// the injected timers, so the tests use fake ones. The shell says "Working on it" the moment the action starts
// (`status.working`); this adds the words after a pause:
//   SLOW_NOTICE_MS      `status.slow`   silence beyond about a second feels broken
//   STILL_WORKING_MS    `status.still`  reassurance for a long wait
// `stop()` is called when the answer, a refusal or a receipt arrives: a pending notice never fires after it. A tap on
// the page meanwhile is dropped, not queued (D-115), so the notice does not tell the visitor to press again (R3).
import { SLOW_NOTICE_MS, STILL_WORKING_MS } from '../config/thresholds';

export interface WaitTimers {
  readonly set: (run: () => void, ms: number) => unknown;
  readonly clear: (handle: unknown) => void;
}

export type WaitKey = 'status.slow' | 'status.still';

export function watchWait(notify: (key: WaitKey) => void, timers: WaitTimers): { stop(): void } {
  const handles = [
    timers.set(() => notify('status.slow'), SLOW_NOTICE_MS),
    timers.set(() => notify('status.still'), STILL_WORKING_MS),
  ];
  return {
    stop() {
      for (const handle of handles) timers.clear(handle);
    },
  };
}
