// `engine.onActionConfirm` (seams.txt §3.6): shows the visitor what a write or an irreversible
// action will do. Resolves `true` only on an explicit Yes; Esc, close, timeout and any other
// value mean No. A presenter that throws gives way to the runtime's own dialog, so the visitor
// still sees one (architecture §7); if that throws too, the runtime rejects the call and
// nothing runs.
import { NO_SPANS, type Spans } from '../obs/spans';
import type {
  ConfirmPresenter,
  ReviewDetails,
  RuntimeConfirmHandler,
  RuntimeConfirmItem,
} from '../types/presenter';
import { type AskGauge, TIMED_OUT, withTimeout } from './ask-guards';

export interface ConfirmPortOptions {
  readonly presenter: ConfirmPresenter;
  /**
   * The site's review table for one item (site.js `reviewDetails`, not a runtime API; seams.txt
   * §3.9). A refusal throws and propagates: the action does not run, and the runtime default is
   * NOT shown in its place.
   */
  readonly reviewDetails: (item: RuntimeConfirmItem) => ReviewDetails;
  /** The handler the runtime had installed before ours (its own dialog, or the site's). */
  readonly fallback: RuntimeConfirmHandler;
  /** Unset means no timer (WCAG 2.2.1). */
  readonly timeoutMs?: number;
  /** Called when the timer fires, so the open dialog can be closed (`dismiss()` of the host). */
  readonly onTimeout?: () => void;
  readonly gauge?: AskGauge;
  readonly spans?: Spans;
}

export function createConfirmHandler(o: ConfirmPortOptions): RuntimeConfirmHandler {
  const spans = o.spans ?? NO_SPANS;
  const track = <T>(ask: () => Promise<T>): Promise<T> => (o.gauge ? o.gauge.track(ask) : ask());
  return (items) =>
    track(async () => {
      const requests = items.map((item) => ({
        action: item.action,
        effect: item.effect,
        site: item.origin,
        reviewDetails: o.reviewDetails(item),
      }));
      try {
        const answer = await withTimeout(o.presenter(requests), o.timeoutMs);
        if (answer === TIMED_OUT) o.onTimeout?.();
        return answer === true;
      } catch {
        spans.note('ss.fallback', { tier: 'runtime-default', reason: 'confirm_presenter_error' });
        return (await o.fallback(items)) === true;
      }
    });
}
