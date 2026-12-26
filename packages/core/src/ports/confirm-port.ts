// `engine.onActionConfirm` (seams.txt §3.6): shows the visitor what a write or an irreversible
// action will do. Resolves `true` only on an explicit Yes; Esc, close, timeout and any other
// value mean No. A presenter that throws gives way to the runtime's own dialog, so the visitor
// still sees one (architecture §7); if that throws too, the runtime rejects the call and
// nothing runs. Two checks come before the visitor is asked, and either declines for good:
//  - origin (D-76): a write or irreversible item for an origin other than the page's, unless it is an
//    allowed peer, is never shown, so a peer's `book_room` cannot borrow the site's own wording;
//  - stale turn (D-79): a confirm with no tap in flight and no current turn comes from a turn the
//    port abandoned (the runtime cannot cancel it) and is declined;
//  - model write (D-158, opt-in): a write or irreversible item that did not come from our direct port is a
//    button a model proposed; it is declined for good, so the model has no path to a write.
import { faultConfirm } from '../debug/shell-faults';
import { NO_SPANS, type Spans } from '../obs/spans';
import type {
  ConfirmPresenter,
  ConfirmRequest,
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
  /** The page's origin, read at each confirm (the runtime's `top.base` origin). Unknown: no write is asked. */
  readonly pageOrigin: () => string | undefined;
  /** Origins whose items may be confirmed besides the page's. Default: none. */
  readonly allowedPeers?: readonly string[];
  /** Off when absent (the port alone cannot know about turns); `attachRuntime` always sets it. */
  readonly stale?: {
    readonly directInFlight: () => boolean;
    readonly turnCurrent: () => boolean;
  };
  /**
   * D-158: a write or irreversible item that did not come from the direct port (so: a button a model proposed)
   * is declined for good, before any dialog. The runtime's own callers pass no second argument; only the direct
   * port passes `direct: true`. Off when absent. A site that keeps write tools (the taxi) must leave it off: a
   * tool's confirm has no second argument either.
   */
  readonly declineModelWrites?: boolean;
  readonly gauge?: AskGauge;
  readonly spans?: Spans;
}

/** The origin of a URL, or undefined when it is not one. */
const originOf = (url: string | undefined): string | undefined => {
  try {
    return url === undefined ? undefined : new URL(url).origin;
  } catch {
    return undefined;
  }
};

/**
 * The handler the runtime calls with the items of one plan. `opts.disclosed` (only our own direct
 * port passes it) says the first n items are run first and are covered by the dialog of the item
 * after them (D-67, D-91): they appear in that dialog as words, not as dialogs of their own.
 */
/** What only our own direct port passes: how many leading items are disclosed, and that the call is the model-free flow's (D-158). */
export interface ConfirmOpts {
  readonly disclosed?: number;
  readonly direct?: boolean;
}

export type DisclosingConfirmHandler = (
  items: readonly RuntimeConfirmItem[],
  opts?: ConfirmOpts,
) => Promise<boolean>;

export function createConfirmHandler(o: ConfirmPortOptions): DisclosingConfirmHandler {
  const spans = o.spans ?? NO_SPANS;
  const track = <T>(ask: () => Promise<T>): Promise<T> => (o.gauge ? o.gauge.track(ask) : ask());
  const allowed = new Set((o.allowedPeers ?? []).flatMap((p) => originOf(p) ?? []));
  const decline = (reason: 'foreign_origin' | 'stale_turn' | 'model_write'): Promise<boolean> => {
    spans.note('ss.fallback', { tier: 'guard', reason });
    return Promise.resolve(false);
  };
  return (items, opts) => {
    const page = originOf(o.pageOrigin());
    const foreign = (item: RuntimeConfirmItem): boolean => originOf(item.origin) !== page || page === undefined;
    if (items.some((i) => i.effect !== 'read' && foreign(i) && !allowed.has(originOf(i.origin) ?? ''))) {
      return decline('foreign_origin');
    }
    if (o.declineModelWrites === true && opts?.direct !== true && items.some((i) => i.effect !== 'read')) return decline('model_write');
    if (o.stale && !o.stale.directInFlight() && !o.stale.turnCurrent()) return decline('stale_turn');
    return track(async () => {
      const requests: ConfirmRequest[] = items.map((item, i) => {
        const base = { action: item.action, effect: item.effect, site: item.origin };
        if (i < (opts?.disclosed ?? 0) && i < items.length - 1) return { ...base, reviewDetails: {}, disclosed: true };
        return foreign(item) ? { ...base, reviewDetails: {}, foreign: true } : { ...base, reviewDetails: o.reviewDetails(item) };
      });
      try {
        const answer = await withTimeout(faultConfirm(o.presenter)(requests), o.timeoutMs);
        if (answer === TIMED_OUT) o.onTimeout?.();
        return answer === true;
      } catch {
        spans.note('ss.fallback', { tier: 'runtime-default', reason: 'confirm_presenter_error' });
        return (await o.fallback(items)) === true;
      }
    });
  };
}
