// Shared by the intent-bus tests: a sink whose answers the test controls, and Targets that submit
// Taps the way the DOM listeners do (a press makes a Tap and hands it to bus.submit).
import { createIntentBus, type IntentBus, type IntentBusDeps, type OtherIntent, type Press, type Targets } from '../../src/input/intent-bus';
import type { Tap } from '../../src/shell/surface';
import type { InputModality } from '../../src/types';

export interface Pending {
  readonly tap: Tap;
  settle(changed?: boolean): void;
  fail(): void;
}

/** A sink that never answers by itself: each Tap waits in `pending` until the test settles it. */
export function manualSink(): { readonly sink: IntentBusDeps['sink']; readonly seen: Tap[]; readonly pending: Pending[] } {
  const seen: Tap[] = [];
  const pending: Pending[] = [];
  const sink: IntentBusDeps['sink'] = (tap) =>
    new Promise<boolean>((resolve, reject) => {
      seen.push(tap);
      pending.push({ tap, settle: (changed = true) => resolve(changed), fail: () => reject(new Error('sink failed')) });
    });
  return { sink, seen, pending };
}

/** Lets promise callbacks run: the bus opens its door in a `.then`. */
export async function flush(): Promise<void> {
  for (let i = 0; i < 6; i++) await Promise.resolve();
}

export const tapOf = (name: string, extra: Partial<Tap> = {}): Tap => ({ action: `$flow.${name}`, ...extra });

/** Targets whose presses each submit one Tap, as a click on the real control does. */
export function submittingTargets(bus: () => IntentBus, fresh: () => boolean = () => true): Targets {
  const press = (tap: Tap): Press => () => void bus().submit(tap, fresh);
  return {
    activate: () => press(tapOf('continue')),
    back: () => press(tapOf('back')),
    more: () => press(tapOf('next')),
    choice: (n) => (n <= 3 ? press(tapOf('choose', { values: { room: `r${n}` } })) : undefined),
  };
}

export function makeBus(opts: { fresh?: () => boolean; other?: (i: OtherIntent, via: InputModality) => void } = {}) {
  const { sink, seen, pending } = manualSink();
  // The targets press through the bus they belong to, so they read it lazily.
  const bus: IntentBus = createIntentBus({ sink, targets: submittingTargets(() => bus, opts.fresh), ...(opts.other ? { other: opts.other } : {}) });
  return { bus, seen, pending };
}
