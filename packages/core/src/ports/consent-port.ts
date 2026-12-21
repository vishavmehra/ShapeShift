// `engine.onConsent` (seams.txt §4.2). The runtime FAILS OPEN here: only the exact string
// "decline" blocks a peer call, and `decision || "allow"` allows undefined, "" and anything else.
// This port is fail-CLOSED: the answer is "allow" or "always" only when the visitor chose it.
// Esc, close, timeout, an error, no presenter and any other value all give "decline".
//  - The card gets the FULL request text. The runtime's own card cuts it at 140 characters
//    (ui.js:979), which hid what a peer would receive (seams.txt C4).
//  - "always" is never offered by our presenter: each peer call needs its own yes.
//  - `vetRequest` is the only place the text is seen before it is sent (seams.txt §4.5): false
//    declines without showing a card (wrong preset prefix, PII-shaped text).
import { NO_SPANS, type Spans } from '../obs/spans';
import type {
  ConsentPresenter,
  RuntimeConsentDecision,
  RuntimeConsentHandler,
} from '../types/presenter';
import { type AskGauge, withTimeout } from './ask-guards';

export interface ConsentPortOptions {
  /** Ours. When it is missing or throws, the runtime's handler (below) is asked instead. */
  readonly presenter?: ConsentPresenter;
  /** The handler the runtime had installed (its own card), or null when there is none. */
  readonly fallback: RuntimeConsentHandler | null;
  readonly vetRequest?: (requestText: string) => boolean;
  /** Unset means no timer (WCAG 2.2.1). */
  readonly timeoutMs?: number;
  readonly gauge?: AskGauge;
  readonly spans?: Spans;
}

const DECLINE: RuntimeConsentDecision = 'decline';

export function createConsentHandler(o: ConsentPortOptions): RuntimeConsentHandler {
  const spans = o.spans ?? NO_SPANS;
  const track = <T>(ask: () => Promise<T>): Promise<T> => (o.gauge ? o.gauge.track(ask) : ask());

  return (info) =>
    track(async (): Promise<RuntimeConsentDecision> => {
      try {
        const requestText = typeof info.requestText === 'string' ? info.requestText : '';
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
            return yes === true ? 'allow' : DECLINE;
          } catch {
            spans.note('ss.fallback', { tier: 'runtime-default', reason: 'consent_presenter_error' });
          }
        }
        if (!o.fallback) return DECLINE;
        const decision = await withTimeout(o.fallback(info), o.timeoutMs);
        return decision === 'allow' || decision === 'always' ? decision : DECLINE;
      } catch {
        return DECLINE;
      }
    });
}
