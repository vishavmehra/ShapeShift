// The options `attachRuntime` takes and the handle it returns (boot.ts). Types only.
import type { Spans } from '../obs/spans';
import type { ActionQueue } from './action-queue';
import type { AskGauge } from './ask-guards';
import type { DialogHost } from './dialog-host';
import type { CopyText } from './dialog-presenters';
import type { RunDirect } from './direct-action-port';
import type { TurnPort } from './turn-port';
import type { ConfirmPresenter, ConsentPresenter, ReviewDetails, RuntimeConfirmItem, RuntimeConsentInfo } from '../types/presenter';
import type { Vault } from '../vault/vault';

export interface PortOptions {
  /** Resolves copy keys for the dialogs (core keys plus the site's). See `createCopyText`. */
  readonly copy?: CopyText;
  /** The catalog dialog. Default: the page's `<ss-dialog-presenter>` (`findDialogHost`). */
  readonly dialogHost?: () => DialogHost | null;
  /**
   * The site's review table for one item (site.js `reviewDetails`, not a runtime API). Keys are
   * copy keys for the line labels. A refusal throws and no dialog is shown.
   */
  readonly reviewDetails?: (item: RuntimeConfirmItem) => ReviewDetails;
  /** Replaces the catalog confirm dialog. Needs `reviewDetails`. */
  readonly confirmPresenter?: ConfirmPresenter;
  /** Replaces the catalog consent dialog. */
  readonly consentPresenter?: ConsentPresenter;
  /** Return false to decline a peer request before any card is shown. */
  readonly vetRequest?: (requestText: string) => boolean;
  /** A refusal with a reason the agent is told (see consent-port.ts `refuse`). */
  readonly refuseConsent?: (info: RuntimeConsentInfo) => string | undefined;
  /** D-47 hand-off 1: the visitor accepted our dialog for these items. Must not throw. */
  readonly onConfirmed?: (items: readonly RuntimeConfirmItem[]) => void;
  /** The page's origin. Default: the origin of the runtime's top network. Items for any other origin are declined (D-76). */
  readonly pageOrigin?: string;
  /** Peer origins whose write and irreversible items may be confirmed (generic words and a host line). Default: none. */
  readonly allowedPeers?: readonly string[];
  /**
   * The site's own chat starts turns the turn port cannot see (the runtime's chat box calls
   * `streamTurn` itself, ui.js:661), so confirms with no tracked turn are asked instead of declined (D-79).
   * A function is read at each confirm: a site that counts the chat's turns itself answers true only while one is running,
   * so a dialog that outlives its turn is still declined as stale (B-078). A plain `true` turns the guard off.
   */
  readonly untrackedTurns?: boolean | (() => boolean);
  /** The front agent's prompt label ("concierge v3") for the `ss.turn` span; absent: the span has no prompt (T-645). */
  readonly prompt?: string;
  /**
   * D-158: decline every write or irreversible confirm that did not come from the direct port, that is, a button a
   * model proposed. For a site whose Concierge has no write tools (the hotel); a site that keeps write tools leaves it off.
   */
  readonly declineModelWrites?: boolean;
  /** The visitor's vault. Its values reach actions as sly_data, for the keys they read only. */
  readonly vault?: Vault;
  /** Step ids the flow has: the `ss.screen` span may name only these (S3-12). */
  readonly steps?: { has(name: string): boolean };
  readonly confirmTimeoutMs?: number;
  readonly consentTimeoutMs?: number;
}

export interface RuntimePorts {
  readonly runDirect: RunDirect;
  readonly queue: ActionQueue;
  readonly turn: TurnPort;
  readonly spans: Spans;
  readonly gauge: AskGauge;
  /**
   * D-47 hand-off 2: asks the visitor about one write the runtime did not confirm, through our
   * dialog and the same queue as every other prompt. Does not call `onConfirmed` (the site is
   * the one asking, so there is no approval to record). Present only when our confirm dialog is
   * installed; absent, the site keeps asking itself.
   */
  readonly confirmWrite?: (item: RuntimeConfirmItem) => Promise<boolean>;
  /** Puts the runtime's own handlers back (Controller.pause / forget) and closes an open dialog. */
  detach(): void;
}
