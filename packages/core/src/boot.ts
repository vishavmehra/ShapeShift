// Attaches the ports to the object the runtime's `boot()` resolves with (seams.txt §3.1).
// `boot()` calls mountApp, which installs the runtime's DEFAULT onActionConfirm, onConsent and
// action-window prompt; so everything here runs AFTER `boot()` resolves and replaces them.
// This module never imports the runtime: the site loads it and hands the result in.
import { createSpans, type Spans } from './obs/spans';
import { createActionQueue, type ActionQueue } from './ports/action-queue';
import { createAskGauge, type AskGauge } from './ports/ask-guards';
import { createConfirmHandler } from './ports/confirm-port';
import { createConsentHandler } from './ports/consent-port';
import { createDirectActionPort, type RunDirect } from './ports/direct-action-port';
import { missingSeams, type RuntimeEngine } from './ports/runtime-engine';
import { createTurnPort, type TurnPort } from './ports/turn-port';
import type { AttachOptions } from './types/public-api';
import type {
  ConfirmPresenter,
  ConsentPresenter,
  ReviewDetails,
  RuntimeConfirmItem,
} from './types/presenter';

export interface PortOptions {
  /** Without both of these the runtime's own confirm dialog stays in place. */
  readonly confirmPresenter?: ConfirmPresenter;
  readonly reviewDetails?: (item: RuntimeConfirmItem) => ReviewDetails;
  /** Without it consent still becomes fail-closed, around the runtime's own card. */
  readonly consentPresenter?: ConsentPresenter;
  /** Return false to decline a peer request before any card is shown. */
  readonly vetRequest?: (requestText: string) => boolean;
  readonly confirmTimeoutMs?: number;
  readonly consentTimeoutMs?: number;
}

export interface RuntimePorts {
  readonly runDirect: RunDirect;
  readonly queue: ActionQueue;
  readonly turn: TurnPort;
  readonly spans: Spans;
  readonly gauge: AskGauge;
  /** Puts the runtime's own handlers back (Controller.pause / forget). */
  detach(): void;
}

/**
 * Throws when `engine` lacks a seam the ports call; the message names seams only. The caller
 * fails open to the original page (technical-doc §7.7, T-engine-error).
 */
export function attachRuntime(
  booted: AttachOptions,
  options: PortOptions = {},
): RuntimePorts {
  const missing = missingSeams(booted.engine);
  if (missing.length) throw new Error(`CONFIG: runtime engine lacks ${missing.join(', ')}`);
  // VERIFY IN RUNTIME: boot() resolves { engine, trace, actions } (index.js:114-120); the first two are used.
  const engine = booted.engine as RuntimeEngine;
  const spans = createSpans(booted.trace);
  const gauge = createAskGauge();

  const runtimeConfirm = engine.onActionConfirm;
  const runtimeConsent = engine.onConsent;

  if (options.confirmPresenter && options.reviewDetails) {
    engine.onActionConfirm = createConfirmHandler({
      presenter: options.confirmPresenter,
      reviewDetails: options.reviewDetails,
      fallback: runtimeConfirm,
      gauge,
      spans,
      ...(options.confirmTimeoutMs !== undefined ? { timeoutMs: options.confirmTimeoutMs } : {}),
    });
  }
  engine.onConsent = createConsentHandler({
    fallback: runtimeConsent,
    gauge,
    spans,
    ...(options.consentPresenter ? { presenter: options.consentPresenter } : {}),
    ...(options.vetRequest ? { vetRequest: options.vetRequest } : {}),
    ...(options.consentTimeoutMs !== undefined ? { timeoutMs: options.consentTimeoutMs } : {}),
  });

  const { runDirect } = createDirectActionPort({ engine, spans });
  return {
    runDirect,
    queue: createActionQueue({ run: runDirect }),
    turn: createTurnPort({ engine, gauge, spans }),
    spans,
    gauge,
    detach() {
      engine.onActionConfirm = runtimeConfirm;
      engine.onConsent = runtimeConsent;
    },
  };
}
