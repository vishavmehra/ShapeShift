/**
 * Registers every catalog element. Idempotent. The engine calls this once at boot.
 * Numbers that belong in config/thresholds.ts are passed in, because the catalog may not
 * import the engine (docs/architecture.md §4.3).
 */
import { defineSsButton } from './ss-button';
import { defineSsChoiceCards } from './ss-choice-cards';
import { defineSsChoiceList } from './ss-choice-list';
import { defineSsDate } from './ss-date';
import { defineSsDialogPresenter } from './ss-dialog-presenter';
import { defineSsErrorSummary } from './ss-error-summary';
import { defineSsHeading } from './ss-heading';
import { defineSsModeSwitch } from './ss-mode-switch';
import { defineSsMoreDetails } from './ss-more-details';
import { defineSsReview } from './ss-review';
import { defineSsStatus } from './ss-status';
import { defineSsStepper } from './ss-stepper';
import { defineSsText } from './ss-text';
import { defineSsTextBlock } from './ss-text-block';
import { defineSsWhy } from './ss-why';

export interface CatalogOptions {
  /** T.ANNOUNCE_MIN_GAP_MS (docs/config-and-thresholds.md §10B). */
  readonly announceMinGapMs: number;
  /**
   * T.DATE_DEFAULT_WINDOW_DAYS (D-143): an ss-date with no min and no max offers the years from
   * today to today + this many days. Left out, an unbounded ss-date offers the current year only.
   */
  readonly dateDefaultWindowDays?: number;
}

export function registerCatalog(options: CatalogOptions): void {
  defineSsHeading();
  defineSsButton();
  defineSsStatus(options.announceMinGapMs);
  defineSsTextBlock();
  defineSsMoreDetails();
  defineSsReview();
  defineSsDialogPresenter();
  defineSsText();
  defineSsStepper();
  defineSsDate(options.dateDefaultWindowDays);
  defineSsChoiceList();
  defineSsChoiceCards();
  defineSsErrorSummary();
  defineSsModeSwitch();
  defineSsWhy();
}
