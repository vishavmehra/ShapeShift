// Attaches the ports to the object the runtime's `boot()` resolves with (seams.txt §3.1).
// `boot()` calls mountApp, which installs the runtime's DEFAULT onActionConfirm, onConsent and
// action-window prompt; so everything here runs AFTER `boot()` resolves and replaces them.
// This module never imports the runtime: the site loads it and hands the result in.
//
// One dialog per write (decisions D-47). A site may keep its own gate that asks before a write
// runs (the hotel does, because the runtime confirms only irreversible actions on the model-tool
// path, runner.js:551-552). Two hand-off points keep that to a single dialog when SHAPESHIFT is
// attached, with nothing site-specific in core:
//   1. `onConfirmed(items)`: called after the visitor accepted OUR dialog, before the runtime runs
//      anything. The site records the approval so its own gate does not ask again.
//   2. `ports.confirmWrite(item)`: the site's gate calls it instead of showing its own dialog.
// Without SHAPESHIFT neither exists and the site's own dialog asks, as before.
import { createSpans, type Spans } from './obs/spans';
import { createActionQueue, type ActionQueue } from './ports/action-queue';
import { createAskGauge, type AskGauge } from './ports/ask-guards';
import { createConfirmHandler } from './ports/confirm-port';
import { createConsentHandler } from './ports/consent-port';
import { type DialogHost, findDialogHost } from './ports/dialog-host';
import { type CopyText, createDialogConfirm, createDialogConsent } from './ports/dialog-presenters';
import { createDirectActionPort, type RunDirect } from './ports/direct-action-port';
import { missingSeams, type RuntimeEngine } from './ports/runtime-engine';
import { createTurnPort, type TurnPort } from './ports/turn-port';
import type {
  ConfirmPresenter,
  ConsentPresenter,
  ReviewDetails,
  RuntimeConfirmItem,
} from './types/presenter';
import type { AttachOptions } from './types/public-api';
import type { Vault } from './vault/vault';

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
  /** D-47 hand-off 1: the visitor accepted our dialog for these items. Must not throw. */
  readonly onConfirmed?: (items: readonly RuntimeConfirmItem[]) => void;
  /** The visitor's vault. Its values reach actions as sly_data, for the keys they read only. */
  readonly vault?: Vault;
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

/**
 * Throws when `engine` lacks a seam the ports call; the message names seams only. The caller
 * fails open to the original page (technical-doc §7.7, T-engine-error).
 */
export function attachRuntime(booted: AttachOptions, options: PortOptions = {}): RuntimePorts {
  const missing = missingSeams(booted.engine);
  if (missing.length) throw new Error(`CONFIG: runtime engine lacks ${missing.join(', ')}`);
  // VERIFY IN RUNTIME: boot() resolves { engine, trace, actions } (index.js:114-120); the first two are used.
  const engine = booted.engine as RuntimeEngine;
  const actionNames = new Set<string>(); // filled by the direct-action port; spans name only these
  const spans = createSpans(booted.trace, { actions: actionNames });
  const gauge = createAskGauge();
  const host = options.dialogHost ?? (() => findDialogHost());
  // Closing a dialog never creates the element.
  const dismiss = (): void => (options.dialogHost ?? (() => findDialogHost(false)))()?.dismiss();

  const runtimeConfirm = engine.onActionConfirm;
  const runtimeConsent = engine.onConsent;

  const confirmPresenter =
    options.confirmPresenter ??
    (options.copy ? createDialogConfirm(host, options.copy) : undefined);
  const consentPresenter =
    options.consentPresenter ??
    (options.copy ? createDialogConsent(host, options.copy) : undefined);

  const confirmHandler =
    confirmPresenter && options.reviewDetails
      ? createConfirmHandler({
          presenter: confirmPresenter,
          reviewDetails: options.reviewDetails,
          fallback: runtimeConfirm,
          gauge,
          spans,
          onTimeout: dismiss,
          ...(options.confirmTimeoutMs !== undefined ? { timeoutMs: options.confirmTimeoutMs } : {}),
        })
      : null;
  if (confirmHandler) {
    engine.onActionConfirm = async (items) => {
      const ok = await confirmHandler(items);
      if (ok) {
        try {
          options.onConfirmed?.(items);
        } catch {
          /* the visitor said yes; a site that fails to record it just asks again */
        }
      }
      return ok;
    };
  }
  engine.onConsent = createConsentHandler({
    fallback: runtimeConsent,
    gauge,
    spans,
    onTimeout: dismiss,
    ...(consentPresenter ? { presenter: consentPresenter } : {}),
    ...(options.vetRequest ? { vetRequest: options.vetRequest } : {}),
    ...(options.consentTimeoutMs !== undefined ? { timeoutMs: options.consentTimeoutMs } : {}),
  });

  const { runDirect } = createDirectActionPort({
    engine,
    spans,
    registered: actionNames,
    ...(options.vault ? { vault: options.vault } : {}),
  });
  return {
    runDirect,
    queue: createActionQueue({ run: runDirect }),
    turn: createTurnPort({ engine, gauge, spans, onAbandon: dismiss }),
    spans,
    gauge,
    // VERIFY IN RUNTIME: askVisitor queues behind consent prompts and runs onActionConfirm (engine.js:167, :423).
    ...(confirmHandler
      ? { confirmWrite: (item: RuntimeConfirmItem) => engine.askVisitor(() => confirmHandler([item])) }
      : {}),
    detach() {
      engine.onActionConfirm = runtimeConfirm;
      // S3-2: with no handler the runtime ALLOWS every peer call (engine.js:185), so never leave none.
      engine.onConsent = runtimeConsent ?? (async () => 'decline');
      dismiss();
    },
  };
}
