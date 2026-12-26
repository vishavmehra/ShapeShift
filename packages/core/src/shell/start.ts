// The one call a site's glue makes: define the catalog elements (idempotent), then boot Site mode.
// Kept apart from boot-site.ts so the unit tests, which have no `customElements`, never define them.
import { registerCatalog } from '../catalog/register';
import { ANNOUNCE_MIN_GAP_MS, DATE_DEFAULT_WINDOW_DAYS } from '../config/thresholds';
import { domTargets } from '../input/dom-targets';
import { defineSsHeadControl } from '../input/controls/ss-head-control';
import { defineSsVoiceControl } from '../input/controls/ss-voice-control';
import { attachKeyboard } from '../input/keyboard/attach';
import type { AttachOptions } from '../types/public-api';
import { bootSite, type SiteBoot, type SiteOptions } from './boot-site';
import { conciergeExtension } from './ext/concierge';
import { perfExtension } from './ext/perf';
import { sessionBannerExtension } from './ext/session-banner';
import { whyExtension } from './ext/why';
import { auditRecordExtension } from './ext/audit-record';
import { debugExtension } from './ext/debug';
import { modeSwitchExtension } from './ext/mode-switch';
import { intentsExtension } from './ext/intents';
import { dialogOpening, intentSaid, registerExtension, screenShown, screenStarting, startExtensions, wantsIntents, type ConciergeSite } from './extensions';
import { MODE_PRESET } from './modes';
import { layoutOfPlan } from './plan-layout';
import type { SiteMode, SiteModeDeps } from './site-mode';
import { speechExtension } from './speech-extension';

/** `root` is the element the surface renders into (`#ss-root`): the intent bus reads its controls and its keys. */
export type StartOptions = Omit<SiteOptions, 'targets' | 'onScreen' | 'onScreenStart' | 'onDialog'> & {
  readonly root: HTMLElement;
  /** The visitor chose a preset whose speech is 'on' (PRESETS[id].speech, D-163): speech starts after the first screen. */
  readonly speechOn?: boolean;
  /** The site's own facts for the Concierge: its currency (so a price in another currency fails the check) and the same-site page that shows the data (B2 register.txt 10). */
  readonly conciergeSite?: ConciergeSite;
};

export function startSite(booted: AttachOptions, options: StartOptions): SiteBoot {
  registerCatalog({
    announceMinGapMs: ANNOUNCE_MIN_GAP_MS,
    dateDefaultWindowDays: DATE_DEFAULT_WINDOW_DAYS,
  });
  // The voice and head buttons live outside the screens (the page places them); both are idempotent.
  defineSsVoiceControl();
  defineSsHeadControl();
  const { root, speechOn, conciergeSite, ...rest } = options;
  const doc = root.ownerDocument;
  // A tab asleep past the hold's warning looks again as soon as it is back (flow.md S-54).
  const onVisible = (look: () => void): (() => void) => {
    // VERIFY IN BROWSER: `visibilitychange` fires when a sleeping tab comes back, with `visibilityState === 'visible'` (all three engines).
    const on = (): void => void (doc.visibilityState === 'visible' && look());
    doc.addEventListener('visibilitychange', on);
    return () => doc.removeEventListener('visibilitychange', on);
  };
  const live: { site?: SiteMode } = {}; // set before the first screen is committed: a screen is built asynchronously
  // Speech is built in: off until the visitor (or a speech-on preset) turns it on, and absent where the browser cannot speak.
  const unregisterSpeech = registerExtension(speechExtension({ on: speechOn === true }));
  // The built-in extensions need nothing the shell does not hold (no lazy chunk): perf marks, the test-session banner (off in production builds), the Concierge (off without a glossary).
  const unregisterBuiltIn = [perfExtension, sessionBannerExtension, conciergeExtension, whyExtension, auditRecordExtension, debugExtension, modeSwitchExtension, intentsExtension].map((e) => registerExtension(e));
  const unregisterAll = (): void => (unregisterSpeech(), unregisterBuiltIn.forEach((u) => u()));
  const onScreen = (s: Parameters<NonNullable<SiteModeDeps['onScreen']>>[0]): void => {
    if (!live.site) return;
    const mode = live.site.mode();
    // The layout half of "Why this screen": what the solver chose for this very page, under the preset of the mode on show (R-2). None for a page nothing solved here.
    const layout = layoutOfPlan(s.plan, MODE_PRESET[mode]);
    screenShown({ ...s, mode, root, ...(layout === undefined ? {} : { layout }) });
  };
  // Intents that are not a press go to the host's own handler first, then to the extensions that own some (repeat, say).
  const other = rest.other !== undefined || wantsIntents() ? { other: ((intent, via) => (rest.other?.(intent, via), intentSaid(intent))) as NonNullable<typeof rest.other> } : {};
  const boot = bootSite(booted, { onVisible, ...rest, ...other, onScreen, onScreenStart: screenStarting, onDialog: dialogOpening, targets: domTargets(root) });
  if (!boot.ok) {
    unregisterAll();
    return boot;
  }
  const { site } = boot;
  live.site = site;
  const detach = attachKeyboard(root, site.bus);
  const stopExtensions = startExtensions({ glossary: rest.glossary, ...(conciergeSite === undefined ? {} : { conciergeSite }), surface: rest.surface, store: site.store, bus: site.bus, mode: site.mode(), locale: site.locale(), root, site, turn: boot.ports.turn, copyFor: boot.copyFor, noteFallback: (attrs) => boot.ports.spans.note('ss.fallback', attrs) });
  return {
    ...boot,
    stop() {
      stopExtensions();
      unregisterAll();
      detach();
      boot.stop();
    },
  };
}
