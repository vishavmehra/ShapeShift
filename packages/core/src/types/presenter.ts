// Presenter callback contracts (api-contracts §10E). Runtime-facing shapes come from the
// reference runtime at pinned commit 59efd72 (seams.txt §3.5-§3.10), where they differ from the
// doc; the SHAPESHIFT-side shapes are what catalog presenters implement. Only
// `ports/{confirm,consent,window}-port.ts` adapt between the two.
import type { Effect } from './effects';
import type { ActionName, JsonPrimitive, JsonValue } from './primitives';

// ---- Confirm ----------------------------------------------------------------------------------

// Proven by tests/e2e/seams-confirm.spec.ts (b): engine.onActionConfirm items shape.
/** One element passed to `engine.onActionConfirm(items)`. */
export interface RuntimeConfirmItem {
  /** Bare action name (not the ref). */
  readonly action: ActionName;
  readonly description: string;
  readonly origin: string;
  readonly effect: Effect;
  readonly arguments: Readonly<Record<string, JsonValue>>;
}
/** Resolves `true` to run. Throwing rejects the call. Falsy means nothing ran. */
export type RuntimeConfirmHandler = (items: readonly RuntimeConfirmItem[]) => Promise<boolean>;

/** The review table: label key to display value. Comes from the site's `reviewDetails` (site code). */
export type ReviewDetails = Readonly<Record<string, JsonPrimitive>>;

/** What a confirm presenter shows for one action. */
export interface ConfirmRequest {
  readonly action: ActionName;
  readonly effect: Effect;
  readonly reviewDetails: ReviewDetails;
  /** Site name or origin the action belongs to (runtime `origin`). */
  readonly site: string;
  /**
   * The action belongs to another origin than the page (an allowed peer, D-76). `reviewDetails` is
   * empty then: the site's table is for the site's own actions. Show generic words and the host.
   */
  readonly foreign?: boolean;
  /**
   * This action runs first and is covered by the dialog of the request after it (D-67, D-91): show
   * it there, as words, and not as a dialog of its own.
   */
  readonly disclosed?: boolean;
}
/** Resolves `true` only on an explicit Yes. Esc, close and timeout resolve `false` (fail closed). */
export type ConfirmPresenter = (items: readonly ConfirmRequest[]) => Promise<boolean>;

// ---- Consent ----------------------------------------------------------------------------------

// Proven by tests/e2e/seams-consent.spec.ts: the engine's own consent logic treats only the exact string
// 'decline' as a refusal. VERIFY IN RUNTIME: the runner half (runner.js:275, 608, 653; seams.txt §4.2) is
// read, not run.
export type RuntimeConsentDecision = 'allow' | 'always' | 'decline';

// VERIFY IN RUNTIME: engine.onConsent info shape (engine.js:185, runner.js ~602-662).
export interface RuntimeConsentInfo {
  readonly kind: 'network' | 'mcp';
  readonly phase?: 'discover' | 'call';
  readonly peerLabel: string;
  /** A host, not an origin. */
  readonly peerOrigin: string;
  /** The full text the peer will see. */
  readonly requestText: string;
  readonly est: { readonly totalTokens: number; readonly costText: string };
}
export type RuntimeConsentHandler = (info: RuntimeConsentInfo) => Promise<RuntimeConsentDecision>;

/** What a consent card shows. Must show the full request text. */
export interface ConsentRequest {
  readonly peerName: string;
  readonly peerOrigin: string;
  readonly requestText: string;
}
/** Resolves `true` only on an explicit Allow. Esc, close and timeout resolve `false`. */
export type ConsentPresenter = (request: ConsentRequest) => Promise<boolean>;

// ---- Partner action window --------------------------------------------------------------------

// Proven by tests/e2e/seams.spec.ts (e): setActionWindowPrompt is exported from runtime/action-transport.js,
// not index.js (seams.txt §3.10). VERIFY IN RUNTIME: the popup Window contract: the prompt resolves with
// the popup Window (the doc says void), and must call window.open inside the visitor's click.
export interface RuntimeActionWindowRequest {
  readonly url: string;
  readonly origin: string;
  readonly brand: string;
  readonly signal: AbortSignal;
}
export type RuntimeActionWindowPrompt = (request: RuntimeActionWindowRequest) => Promise<Window>;
export type SetActionWindowPrompt = (prompt: RuntimeActionWindowPrompt) => void;

/** What the "open the partner's page" prompt shows. Rejecting cancels. */
export interface ActionWindowRequest {
  readonly url: string;
  readonly peerName: string;
  readonly signal: AbortSignal;
}
export type ActionWindowPresenter = (request: ActionWindowRequest) => Promise<Window>;
