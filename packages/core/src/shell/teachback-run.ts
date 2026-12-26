// One-step teach-back in the shell (flow.md S-12c, A-054): when the visitor presses the irreversible action's
// button on the review, one question about the fact they are about to commit comes first ("How many nights are you
// booking?"). Right, or after the plain explanation: the runtime's confirmation dialog follows, as ever (R3). The
// question never replaces the confirmation. No model is called (R2); the screen is a checked plan of copy keys.
import type { DataStore } from '../data/store';
import { createTeachBack, teachBackOn, type TeachBack, type TeachBackSpec } from '../flow/teachback';
import { presetDef } from '../steward/presets';
import type { Derived, ScreenPlan, SsError, StepId } from '../types';
import { MODE_PRESET, type Mode } from './modes';
import type { ScreenSource } from './surface';

const DATA = '$data.';

export interface TeachBackRun {
  /** The irreversible action's button was pressed. A promise when the question is asked, undefined when it is not (go on as usual). */
  begin(proceed: () => Promise<boolean>): Promise<boolean> | undefined;
  /** A press on the question's screen (`continue`, or `back` to leave it). Undefined when nothing is being asked. */
  tap(name: string, values: Readonly<Record<string, string | number>> | undefined): Promise<boolean> | undefined;
  /** Another screen took over: nothing is being asked any more. */
  reset(): void;
}

export interface TeachBackRunDeps {
  readonly spec: TeachBackSpec;
  readonly screens: ScreenSource;
  readonly data: DataStore;
  readonly mode: () => Mode;
  readonly derived: () => Derived;
  /** The step the flow is on now. */
  readonly at: () => StepId;
  /** Draw a checked plan as the current screen (a new generation, no step count). */
  readonly draw: (plan: ScreenPlan) => Promise<void>;
  /** A question screen could not be built: stop, fail open. */
  readonly fail: (errors: readonly SsError[]) => void;
  /** Back from the question: the review again. */
  readonly leave: () => void;
}

/** What the dialog will book, from the data now: a whole number, or null (then no question is asked; the dialog still shows the fact). */
function expectedOf(spec: TeachBackSpec, data: DataStore): number | null {
  const raw = spec.fact.startsWith(DATA) ? data.at(spec.fact.slice(DATA.length)) : undefined;
  const n = typeof raw === 'number' || (typeof raw === 'string' && raw.trim() !== '') ? Number(raw) : NaN; // a read may give the count as text
  return Number.isSafeInteger(n) ? n : null;
}

export function createTeachBackRun(d: TeachBackRunDeps): TeachBackRun {
  let asking: TeachBack | null = null;
  return {
    begin(proceed) {
      const expected = expectedOf(d.spec, d.data);
      if (expected === null || d.at() !== d.spec.step || d.screens.teach === undefined) return undefined;
      if (!teachBackOn(presetDef(MODE_PRESET[d.mode()]).teachBack)) return undefined;
      const teach = d.screens.teach;
      const run = createTeachBack(expected, {
        proceed,
        show: async (round) => {
          const built = teach(round, expected, d.derived());
          if (!built.ok) {
            asking = null;
            return d.fail(built.errors);
          }
          const plan = built.pages[0];
          if (plan !== undefined) await d.draw(plan);
        },
      });
      asking = run;
      return run.start().then(() => true);
    },
    tap(name, values) {
      if (asking === null || asking.round === null) return undefined;
      if (name === 'back') {
        asking = null;
        d.leave();
        return Promise.resolve(true);
      }
      if (name !== 'continue') return undefined;
      return asking.tap(values === undefined ? undefined : Object.fromEntries(Object.entries(values).map(([k, v]) => [k, String(v)])));
    },
    reset() {
      asking = null;
    },
  };
}
