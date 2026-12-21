// The one call a site's glue makes: define the catalog elements (idempotent), then boot Site mode.
// Kept apart from boot-site.ts so the unit tests, which have no `customElements`, never define them.
import { registerCatalog } from '../catalog/register';
import { ANNOUNCE_MIN_GAP_MS, DATE_DEFAULT_WINDOW_DAYS } from '../config/thresholds';
import { domTargets } from '../input/dom-targets';
import { attachKeyboard } from '../input/keyboard/attach';
import type { AttachOptions } from '../types/public-api';
import { bootSite, type SiteBoot, type SiteOptions } from './boot-site';

/** `root` is the element the surface renders into (`#ss-root`): the intent bus reads its controls and its keys. */
export type StartOptions = Omit<SiteOptions, 'targets'> & { readonly root: HTMLElement };

export function startSite(booted: AttachOptions, options: StartOptions): SiteBoot {
  registerCatalog({
    announceMinGapMs: ANNOUNCE_MIN_GAP_MS,
    dateDefaultWindowDays: DATE_DEFAULT_WINDOW_DAYS,
  });
  const { root, ...rest } = options;
  const boot = bootSite(booted, { ...rest, targets: domTargets(root) });
  if (!boot.ok) return boot;
  const detach = attachKeyboard(root, boot.site.bus);
  return {
    ...boot,
    stop() {
      detach();
      boot.stop();
    },
  };
}
