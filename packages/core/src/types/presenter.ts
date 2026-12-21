// Presenter callback contracts (api-contracts §10E). Runtime-facing shapes come from the
// reference runtime at pinned commit 59efd72 (seams.txt §3.5-§3.10), where they differ from the
// doc; the SHAPESHIFT-side shapes are what catalog presenters implement. Only
// `ports/{confirm,consent,window}-port.ts` adapt between the two.
import type { Effect } from './effects';
import type { ActionName, JsonPrimitive, JsonValue } from './primitives';

// ---- Confirm ----------------------------------------------------------------------------------

// VERIFY IN RUNTIME: engine.onActionConfirm items shape (engine.js:136, actions.js execute).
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
}
/** Resolves `true` only on an explicit Yes. Esc, close and timeout resolve `false` (fail closed). */
export type ConfirmPresenter = (items: readonly ConfirmRequest[]) => Promise<boolean>;

// ---- Consent ----------------------------------------------------------------------------------

// VERIFY IN RUNTIME: the engine treats only the exact string 'decline' as a refusal; any other
// value, including undefined, allows the call (runner.js:275, 608, 653; seams.txt §4.2).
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

// VERIFY IN RUNTIME: setActionWindowPrompt exists only at 59efd72 and is exported from
// runtime/action-transport.js, not index.js (seams.txt §3.10). The prompt resolves with the
// popup Window (the doc says void), and must call window.open inside the visitor's click.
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
