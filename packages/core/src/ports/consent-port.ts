// `engine.onConsent` (seams.txt §4.2). The runtime FAILS OPEN here: only the exact string
// "decline" blocks a peer call, and `decision || "allow"` allows undefined, "" and anything else.
// This port is fail-CLOSED: the answer is "allow" or "always" only when the visitor chose it.
// Esc, close, timeout, an error, no presenter and any other value all give "decline".
//  - The card gets the FULL request text. The runtime's own card cuts it at 140 characters
//    (ui.js:979), which hid what a peer would receive (seams.txt C4).
//  - "always" is never offered by our presenter: each peer call needs its own yes.
//  - `vetRequest` is the only place the text is seen before it is sent (seams.txt §4.5): false
//    declines without showing a card (wrong preset prefix, PII-shaped text).
//  - `refuse` is the same check with a reason: its words are thrown, so they reach the agent as the tool's error and it can
//    reword the request (D-106). A throw cannot let a call through, so this stays fail-closed.
import { NO_SPANS, type Spans } from '../obs/spans';
import type {
  ConsentPresenter,
  RuntimeConsentDecision,
  RuntimeConsentHandler,
  RuntimeConsentInfo,
} from '../types/presenter';
import { type AskGauge, TIMED_OUT, withTimeout } from './ask-guards';

export interface ConsentPortOptions {
  /** Ours. When it is missing or throws, the runtime's handler (below) is asked instead. */
  readonly presenter?: ConsentPresenter;
  /** The handler the runtime had installed (its own card), or null when there is none. */
  readonly fallback: RuntimeConsentHandler | null;
  readonly vetRequest?: (requestText: string) => boolean;
  /** The site's own refusal (the Steward's `request.refuse.*`): returns the reason, in the site's words, or undefined to go on. A throw from it refuses too. */
  readonly refuse?: (info: RuntimeConsentInfo) => string | undefined;
  /** Unset means no timer (WCAG 2.2.1). */
  readonly timeoutMs?: number;
  /** Called when the timer fires, so the open dialog can be closed (`dismiss()` of the host). */
  readonly onTimeout?: () => void;
  readonly gauge?: AskGauge;
  readonly spans?: Spans;
}

const DECLINE: RuntimeConsentDecision = 'decline';

// A fact about the pinned runtime's own card, not a tunable (so not in thresholds.ts).
// Proven by tests/e2e/seams-consent.spec.ts: ui.js cuts requestText at 140 chars on the default consent card.
export const RUNTIME_CARD_CHARS = 140;

export function createConsentHandler(o: ConsentPortOptions): RuntimeConsentHandler {
  const spans = o.spans ?? NO_SPANS;
  const track = <T>(ask: () => Promise<T>): Promise<T> => (o.gauge ? o.gauge.track(ask) : ask());

  return (info) =>
    track(async (): Promise<RuntimeConsentDecision> => {
      const why = o.refuse?.(info);
      if (why !== undefined) throw new Error(why); // outside the try below: the reason must reach the agent, not become a plain decline
      try {
        // S3-3: no text to show means nothing to consent to.
        const requestText = info.requestText;
        if (typeof requestText !== 'string' || requestText === '') return DECLINE;
        if (o.vetRequest && !o.vetRequest(requestText)) {
          spans.note('ss.fallback', { tier: 'consent', reason: 'request_vetoed' });
          return DECLINE;
        }
        if (o.presenter) {
          try {
            const yes = await withTimeout(
              o.presenter({
                peerName: String(info.peerLabel ?? ''),
                peerOrigin: String(info.peerOrigin ?? ''),
                requestText,
              }),
              o.timeoutMs,
            );
            if (yes === TIMED_OUT) o.onTimeout?.();
            return yes === true ? 'allow' : DECLINE;
          } catch {
            spans.note('ss.fallback', { tier: 'runtime-default', reason: 'consent_presenter_error' });
          }
        }
        if (!o.fallback) return DECLINE;
        // S2-1: the runtime card truncates, so the visitor could not read what they would allow.
        if (requestText.length > RUNTIME_CARD_CHARS) {
          spans.note('ss.fallback', { tier: 'runtime-default', reason: 'request_too_long' });
          return DECLINE;
        }
        const decision = await withTimeout(o.fallback(info), o.timeoutMs);
        if (decision === TIMED_OUT) o.onTimeout?.();
        // S2-1: never pass "always" on; the runtime would skip every later check (engine.js:187,190).
        return decision === 'allow' || decision === 'always' ? 'allow' : DECLINE;
      } catch {
        return DECLINE;
      }
    });
}
