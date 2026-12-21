// The one call a site's glue makes: define the catalog elements (idempotent), then boot Site mode.
// Kept apart from boot-site.ts so the unit tests, which have no `customElements`, never define them.
import { registerCatalog } from '../catalog/register';
import { ANNOUNCE_MIN_GAP_MS } from '../config/thresholds';
import type { AttachOptions } from '../types/public-api';
import { bootSite, type SiteBoot, type SiteOptions } from './boot-site';

export function startSite(booted: AttachOptions, options: SiteOptions): SiteBoot {
  registerCatalog({ announceMinGapMs: ANNOUNCE_MIN_GAP_MS });
  return bootSite(booted, options);
}
