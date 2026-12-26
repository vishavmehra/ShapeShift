// Attaches the ports to the object the runtime's `boot()` resolves with (seams.txt §3.1). Site mode
// (shell/boot-site.ts) starts on top of this. `boot()` calls mountApp, which installs the runtime's
// DEFAULT onActionConfirm, onConsent and action-window prompt; so everything here runs AFTER
// `boot()` resolves and replaces them. This module never imports the runtime: the site loads it
// and hands the result in.
//
// One dialog per write (decisions D-47). A site may keep its own gate that asks before a write
// runs (the hotel does, because the runtime confirms only irreversible actions on the model-tool
// path, runner.js:551-552). Two hand-off points keep that to a single dialog when SHAPESHIFT is
// attached, with nothing site-specific in core:
//   1. `onConfirmed(items)`: called after the visitor accepted OUR dialog, before the runtime runs
//      anything. The site records the approval so its own gate does not ask again. With an undo
//      first (D-91) the dialog covers two items and each is noted just before it runs, because the
//      undo's own bookkeeping may drop an approval noted earlier (the hotel's ledger does).
//   2. `ports.confirmWrite(item)`: the site's gate calls it instead of showing its own dialog.
// Without SHAPESHIFT neither exists and the site's own dialog asks, as before.
import { createSpans } from './obs/spans';
import { createActionQueue } from './ports/action-queue';
import { createActivity } from './ports/activity';
import { createAskGauge } from './ports/ask-guards';
import { createConfirmHandler, type ConfirmOpts } from './ports/confirm-port';
import { createConsentHandler } from './ports/consent-port';
import { findDialogHost } from './ports/dialog-host';
import { createDialogConfirm, createDialogConsent } from './ports/dialog-presenters';
import { createDirectActionPort } from './ports/direct-action-port';
import type { PortOptions, RuntimePorts } from './ports/port-options';
import { missingSeams, type RuntimeEngine } from './ports/runtime-engine';
import { createTurnPort } from './ports/turn-port';
import type { RuntimeConfirmItem } from './types/presenter';
import type { AttachOptions } from './types/public-api';

export type { PortOptions, RuntimePorts } from './ports/port-options';

/**
 * Throws when `engine` lacks a seam the ports call; the message names seams only. The caller
 * fails open to the original page (technical-doc §7.7, T-engine-error).
 */
export function attachRuntime(booted: AttachOptions, options: PortOptions = {}): RuntimePorts {
  const missing = missingSeams(booted.engine);
  if (missing.length) throw new Error(`CONFIG: runtime engine lacks ${missing.join(', ')}`);
  // Proven by tests/e2e/seams.spec.ts (a): boot() resolves { engine, trace, actions }; the first two are used.
  const engine = booted.engine as RuntimeEngine;
  const actionNames = new Set<string>(); // filled by the direct-action port; spans name only these
  const spans = createSpans(booted.trace, { actions: actionNames, ...(options.steps ? { steps: options.steps } : {}), ...(options.prompt === undefined ? {} : { prompts: new Set([options.prompt]) }) });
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

  const activity = createActivity(); // taps in flight (D-79)
  const turn = createTurnPort({ engine, gauge, spans, onAbandon: dismiss, ...(options.prompt === undefined ? {} : { prompt: options.prompt }) });
  const confirmHandler =
    confirmPresenter && options.reviewDetails
      ? createConfirmHandler({
          presenter: confirmPresenter,
          reviewDetails: options.reviewDetails,
          fallback: runtimeConfirm,
          // The page is the origin of the runtime's top network unless the site says otherwise (D-76).
          pageOrigin: () => options.pageOrigin ?? engine.top?.base,
          ...(options.allowedPeers ? { allowedPeers: options.allowedPeers } : {}),
          ...(options.declineModelWrites ? { declineModelWrites: true } : {}),
          stale: {
            directInFlight: activity.active,
            turnCurrent: () => (typeof options.untrackedTurns === 'function' ? options.untrackedTurns() : options.untrackedTurns === true) || turn.isCurrent(),
          },
          gauge,
          spans,
          onTimeout: dismiss,
          ...(options.confirmTimeoutMs !== undefined ? { timeoutMs: options.confirmTimeoutMs } : {}),
        })
      : null;
  if (confirmHandler) {
    // `opts` is ours, not the runtime's: the direct port passes {disclosed} so an undo and the new write share
    // one dialog (D-67, D-91). The runtime's own callers pass only items.
    engine.onActionConfirm = async (items, opts?: ConfirmOpts) => {
      const ok = await confirmHandler(items, opts);
      // An undo first: the direct port notes each item just before it runs (D-91), not all at once here.
      if (ok && opts?.disclosed === undefined) {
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
    ...(options.refuseConsent ? { refuse: options.refuseConsent } : {}),
    ...(options.consentTimeoutMs !== undefined ? { timeoutMs: options.consentTimeoutMs } : {}),
  });

  const { runDirect } = createDirectActionPort({
    engine,
    spans,
    registered: actionNames,
    activity,
    ...(confirmHandler && options.onConfirmed ? { approve: options.onConfirmed } : {}),
    ...(options.vault ? { vault: options.vault } : {}),
  });
  return {
    runDirect,
    queue: createActionQueue({ run: runDirect }),
    turn,
    spans,
    gauge,
    // Proven by tests/e2e/seams-consent.spec.ts: askVisitor queues behind a consent card and runs onActionConfirm.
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
