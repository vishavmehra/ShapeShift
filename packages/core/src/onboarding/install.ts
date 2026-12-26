// The one call a site's glue makes for the visitor control surface: the header strip, onboarding, "My
// settings", Show original, Forget me and the kill switch (`?shapeshift=off`). Browser only.
//
//   const surface = installControlSurface({ doc: document, mount: header, site, explain, wipe, ... });
//   await surface.ready;               // the saved profile is read; the strip shows the right button
//   surface.controller.open();         // what "Personalise this site" does; the strip does it for the visitor
//
// With the kill switch on, nothing is mounted and nothing is read or written (controller/kill-switch.ts).
import type { OnboardSample } from '../catalog/ss-onboard-parts';
import { createController } from '../controller/controller';
import { isKilled } from '../controller/kill-switch';
import { createKioskWatch, type KioskTimers } from '../controller/kiosk';
import type { ControlUi, ControllerState, ShapedSite, ShapeShiftController } from '../controller/types';
import { browserStoreDeps, createProfileStore, type ProfileStore } from '../profile/store';
import type { LayoutWhy, WhyReport } from '../types';
import { createPresenter } from './presenter';

export interface InstallOptions {
  readonly doc: Document;
  /** The header element the strip goes into, after the skip link and in the same place on every page. */
  readonly mount: HTMLElement;
  readonly site: ShapedSite;
  readonly explain: () => WhyReport;
  readonly layoutWhy?: () => LayoutWhy | null;
  /** `false`: no "Why this screen" button in the strip, for a site with no screen to describe. Default: shown. */
  readonly why?: boolean;
  /** The shaped page's render root; "My settings" takes its look from it. */
  readonly look?: HTMLElement;
  /** From controller/wipe.ts `createWiper`: vault, caches, session state. */
  readonly wipe?: () => void;
  /** Default: the browser's IndexedDB and WebCrypto. */
  readonly store?: ProfileStore;
  /**
   * Shared-computer mode (a kiosk, a library, a shared desk): nothing is ever written to the device, the panel offers no
   * choice about it, the page's own keys are cleared when it is left, and after KIOSK_IDLE_MS without a press the visitor
   * is warned and, unless they press anything within KIOSK_WARN_MS, everything is forgotten (privacy.md §7).
   */
  readonly kiosk?: boolean;
  /** For tests: the clock the shared-computer countdown uses. Default: the window's timers. */
  readonly timers?: KioskTimers;
  /** Default: `doc.defaultView.location.search`. */
  readonly search?: string;
  readonly sample?: OnboardSample;
  readonly now?: () => Date;
}

export interface ControlSurface {
  readonly controller: ShapeShiftController;
  /** Resolves with the state once the saved profile has been read. */
  readonly ready: Promise<ControllerState>;
  dispose(): void;
}

export function installControlSurface(o: InstallOptions): ControlSurface {
  const search = o.search ?? o.doc.defaultView?.location.search ?? '';
  const killed = isKilled(search);
  const kiosk = o.kiosk === true && !killed;
  const act: { run: (action: string) => void } = { run: () => undefined };
  const presenter = createPresenter({
    doc: o.doc,
    mount: killed ? null : o.mount,
    ...(o.why === false ? { why: false } : {}),
    ...(o.look === undefined ? {} : { look: o.look }),
    ...(o.sample === undefined ? {} : { sample: o.sample }),
    onAction: (action) => act.run(action),
  });
  const controller = createController({
    store: o.store ?? createProfileStore({ ...browserStoreDeps(), memoryOnly: kiosk }),
    kiosk,
    site: o.site,
    ui: presenter.ui,
    explain: o.explain,
    search,
    ...(o.layoutWhy === undefined ? {} : { layoutWhy: o.layoutWhy }),
    ...(o.wipe === undefined ? {} : { wipe: o.wipe }),
    ...(o.now === undefined ? {} : { now: o.now }),
  });
  act.run = (action) => {
    // open and use are the same call: the controller applies a saved profile or starts onboarding.
    if (action === 'open' || action === 'use') void controller.open();
    else if (action === 'settings') void controller.preferences();
    else if (action === 'why') presenter.why(whyOf(controller));
    else if (action === 'original') controller.pause();
    else if (action === 'resume') controller.resume();
  };
  const stopKiosk = kiosk ? watchKiosk(o, controller, presenter.ui) : (): void => undefined;
  return {
    controller,
    ready: controller.init(),
    dispose() {
      stopKiosk();
      presenter.dispose();
    },
  };
}

/** A site that has not wired `explain` still gets a dialog: it says no screen can be described yet. */
function whyOf(controller: ShapeShiftController): WhyReport {
  try {
    return controller.explain();
  } catch {
    return { shown: false };
  }
}

const ACTIVITY = ['pointerdown', 'keydown', 'focusin'] as const;

/** Shared-computer mode: the idle countdown, and the page's own keys cleared when the page is left. Returns the stop. */
function watchKiosk(o: InstallOptions, controller: ShapeShiftController, ui: ControlUi): () => void {
  const win = o.doc.defaultView;
  const timers: KioskTimers = o.timers ?? {
    set: (run, ms) => win?.setTimeout(run, ms),
    clear: (handle) => win?.clearTimeout(handle as number),
  };
  const watch = createKioskWatch({
    timers,
    hasSettings: () => controller.state === 'saved' || controller.state === 'active' || controller.state === 'paused',
    warn: () => ui.say('kiosk_warn'),
    keep: () => ui.say('clear'),
    expire: () => void controller.forgetAll(),
  });
  const touch = (): void => watch.touch();
  const leave = (): void => o.wipe?.();
  for (const type of ACTIVITY) o.doc.addEventListener(type, touch, { capture: true, passive: true });
  win?.addEventListener('pagehide', leave);
  return () => {
    watch.stop();
    for (const type of ACTIVITY) o.doc.removeEventListener(type, touch, { capture: true });
    win?.removeEventListener('pagehide', leave);
  };
}
