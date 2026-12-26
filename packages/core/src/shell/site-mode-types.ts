// The shapes of Site mode's start-up dependencies and of what it hands back (site-mode.ts holds the behaviour).
import type { DataStore } from '../data/store';
import type { SpecCopy } from '../flow/step-spec';
import type { TeachBackSpec } from '../flow/teachback';
import type { FlowStore, FlowStoreDeps } from '../flow/store';
import type { IntentBus, OtherIntent, Targets } from '../input/intent-bus';
import type { Spans } from '../obs/spans';
import type { SpokenSource } from '../output/plan-text';
import type { ActionQueue } from '../ports/action-queue';
import type { CopyText } from '../ports/dialog-presenters';
import type { ActionContract, FlowGraph, InputModality, NeedsMap, ScreenPlan, SsError, StepId } from '../types';
import type { Vault } from '../vault/vault';
import type { FlowLog } from './flow-log';
import type { Mode } from './modes';
import type { GateEvidence, RenderRoot, ScreenSource, Surface } from './surface';

export interface SiteModeDeps {
  readonly graph: FlowGraph;
  readonly contracts: readonly ActionContract[];
  readonly queue: ActionQueue;
  readonly spans: Spans;
  readonly vault: Vault;
  readonly surface: Surface;
  readonly screens: ScreenSource;
  /** Copy key to SafeText for a locale (`createCopyText` over the loaded table and glossary). */
  readonly copyFor: (locale: string) => CopyText;
  readonly mode?: Mode;
  /** The site spec: it maps a review group to the step that owns it (D-75). */
  readonly spec?: SpecCopy;
  /** Fields whose value an action wants as a number. */
  readonly numeric?: ReadonlySet<string>;
  /** Measured needs (calibration) layered under the mode's preset. */
  readonly needs?: NeedsMap;
  readonly siteLocale?: string;
  readonly data?: DataStore;
  readonly storeDeps?: FlowStoreDeps;
  /** Where the session's events are kept so a restored tab picks up (F-08). Absent: nothing is kept. Holds no personal value. */
  readonly flowLog?: FlowLog;
  readonly onFailOpen?: (errors: readonly SsError[]) => void;
  /** What the shown screen offers an intent to press (`domTargets(root)` in the browser). */
  readonly targets?: Targets;
  /** Intents that are not a press (help, repeat, free speech). The text of `say` goes only to a port that asks consent first. */
  readonly other?: (intent: OtherIntent, via: InputModality) => void;
  /** The clock for the hold warning, epoch ms. Default `Date.now`. */
  readonly now?: () => number;
  /** The tab coming back to the foreground (`visibilitychange`); a sleeping tab's hold timer may be late. Returns how to stop. */
  readonly onVisible?: (look: () => void) => () => void;
  /** A screen for this step was committed and is the one on show (extensions.ts). Carries no values. */
  readonly onScreen?: (screen: { readonly step: StepId; readonly locale: string; readonly plan: ScreenPlan; readonly source: SpokenSource; readonly gate?: GateEvidence }) => void;
  /** The question asked before the irreversible action (one-step, S-12c). Absent: none. */
  readonly teachBack?: TeachBackSpec;
  /** A screen is about to be built and audited; the one on show is still there (extensions.ts). */
  readonly onScreenStart?: () => void;
  /** True while the visitor has a prompt open (the runtime's dialog): the slow-action notices wait, since the visitor, not the site, is taking the time. */
  readonly visitorBusy?: () => boolean;
}

export interface SiteMode {
  readonly store: FlowStore;
  /** The one door for every press (D-115): keyboard, voice, head, switch and touch all come through it. */
  readonly bus: IntentBus;
  readonly data: DataStore;
  mode(): Mode;
  /** BCP 47 of the copy the screens are drawn in (the mode's locale). */
  locale(): string;
  /** The current mode's look (target size, text scale, theme, motion) on another element, such as the dialog. */
  look(target: RenderRoot): void;
  /**
   * The preset, derive, tokens, then the current step again, every answer kept. Focus lands on its h1.
   * `needs` (the visitor's measured values, including `language.read`) replace the earlier ones for this and every later render; omitted: unchanged.
   * VERIFY IN BROWSER: the h1 focus is ignored while a modal <dialog> (My settings) is open (inert content), so the caller refocuses the h1 when the panel closes.
   * Called after `showOriginal()` it shows the shaped screen again: the commit un-hides `#ss-root` (compile/commit.ts).
   */
  setMode(mode: Mode, needs?: NeedsMap): Promise<void>;
  /** Resolves when no screen is being built and no action is running. */
  idle(): Promise<void>;
  stop(): void;
}

