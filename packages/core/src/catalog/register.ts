/**
 * Registers every catalog element. Idempotent. The engine calls this once at boot.
 * Numbers that belong in config/thresholds.ts are passed in, because the catalog may not
 * import the engine (docs/architecture.md §4.3).
 */
import { defineSsButton } from './ss-button';
import { defineSsHeading } from './ss-heading';
import { defineSsStatus } from './ss-status';

export interface CatalogOptions {
  /** T.ANNOUNCE_MIN_GAP_MS (docs/config-and-thresholds.md §10B). */
  readonly announceMinGapMs: number;
}

export function registerCatalog(options: CatalogOptions): void {
  defineSsHeading();
  defineSsButton();
  defineSsStatus(options.announceMinGapMs);
}
