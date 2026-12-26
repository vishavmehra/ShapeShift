// The real ControlUi: onboarding and "My settings" as modal dialogs built from the catalog, and the header
// strip. Browser only (it creates elements). The decisions live in ./flow.ts and controller/controller.ts;
// this file only carries events between the elements and them. Nodes come from createElement only (R4).
import { copyText } from '../catalog/catalog-copy';
import { defineSsOnboard, ONBOARD_INTENT_EVENT, type SsOnboard } from '../catalog/ss-onboard';
import { MODE_COPY, type OnboardIntent, type OnboardSample } from '../catalog/ss-onboard-parts';
import {
  definePersonaliseButton,
  PERSONALISE_ACTION_EVENT,
  type PersonaliseAction,
  type PersonaliseDetail,
  type SsPersonaliseButton,
} from '../catalog/ss-personalise-button';
import { defineSsPreferences, PREFERENCES_INTENT_EVENT, type PreferencesIntent, type SsPreferences } from '../catalog/ss-preferences';
import { defineSsWhyScreen, WHY_SCREEN_CLOSE_EVENT, type SsWhyScreen } from '../catalog/ss-why-screen';
import type { ControlUi, Notice, OnboardResult } from '../controller/types';
import { KIOSK_WARN_MS } from '../config/thresholds';
import type { PresetFamily, WhyReport } from '../types';
import { startOnboarding, stepOnboarding, viewOf } from './flow';

const MS_PER_SECOND = 1_000;

export interface PresenterDeps {
  readonly doc: Document;
  /** Where the header strip goes (after the skip link). `null`: no strip, for the kill switch. */
  readonly mount: HTMLElement | null;
  /** Where dialogs are added; default `<body>`. */
  readonly dialogHost?: HTMLElement;
  /** The shaped page's render root: "My settings" takes its mode, theme and sizes, so it reads like the page the visitor chose. */
  readonly look?: HTMLElement;
  /** The real step's own labels for the previews. Resolved text from the site's copy, or none for generic ones. */
  readonly sample?: OnboardSample;
  /** `false`: the strip has no "Why this screen" button (a site that cannot describe its screens). Default: shown. */
  readonly why?: boolean;
  /** The header strip's buttons. Set by install.ts once the controller exists. */
  readonly onAction: (action: PersonaliseAction) => void;
}

export interface Presenter {
  readonly ui: ControlUi;
  /** The strip, or null. */
  readonly strip: SsPersonaliseButton | null;
  /** "Why this screen": a dialog with the report, focus back to the strip's button when it closes. */
  why(report: WhyReport): void;
  dispose(): void;
}

const NOTICE_KEY: Readonly<Record<Exclude<Notice, 'clear'>, string>> = {
  forgot: 'personalise.forgot',
  forgot_partial: 'personalise.forgot_partial',
  memory: 'personalise.memory_note',
  returning: 'personalise.returning',
  paused: 'personalise.paused',
  resumed: 'personalise.resumed',
  fail_open: 'personalise.fail_open',
  kiosk_warn: 'personalise.kiosk_warn',
};

/** The words a notice fills in: the mode's name for "Using your settings", the seconds for the shared-computer warning. */
function noticeParams(notice: Notice, family: PresetFamily | undefined): readonly string[] | undefined {
  if (notice === 'kiosk_warn') return [String(KIOSK_WARN_MS / MS_PER_SECOND)];
  return family === undefined ? undefined : [copyText(`${MODE_COPY[family]}.name`)];
}

const LOOK_ATTRS = ['data-ss-mode', 'data-ss-theme', 'data-ss-motion'] as const;
const LOOK_PROPS = ['--ss-target', '--ss-text-scale'] as const;

/** The dialog sits outside the render root, so the tokens that root carries are copied onto it (S2). */
function takeLook(from: HTMLElement | undefined, to: HTMLElement): void {
  if (from === undefined) return;
  for (const name of LOOK_ATTRS) {
    const value = from.getAttribute(name);
    if (value !== null) to.setAttribute(name, value);
  }
  for (const name of LOOK_PROPS) {
    const value = from.style.getPropertyValue(name);
    if (value !== '') to.style.setProperty(name, value);
  }
}

/** Where focus goes when a dialog closes: what had it, else the strip's main button (Safari does not focus a button on click). */
function opener(doc: Document, strip: SsPersonaliseButton | null): HTMLElement | null {
  const active = doc.activeElement;
  if (active instanceof HTMLElement && active !== doc.body) return active;
  return strip?.querySelector('button') ?? null;
}

function giveFocusBack(doc: Document, to: HTMLElement | null): void {
  // VERIFY IN BROWSER: WebKit keeps the page inert until its next layout after a modal closes, and drops a focus()
  // made before it; reading a layout property first fixes that (tests/onboarding, webkit project).
  void doc.body.offsetHeight;
  if (to?.isConnected === true) to.focus();
}

export function defineControlElements(): void {
  defineSsOnboard();
  defineSsPreferences();
  definePersonaliseButton();
  defineSsWhyScreen();
}

export function createPresenter(deps: PresenterDeps): Presenter {
  defineControlElements();
  const host = deps.dialogHost ?? deps.doc.body;
  let strip: SsPersonaliseButton | null = null;
  const onStrip = (event: Event): void => deps.onAction((event as CustomEvent<PersonaliseDetail>).detail.action);
  if (deps.mount !== null) {
    strip = deps.doc.createElement('ss-personalise-button');
    if (deps.why === false) strip.setAttribute('no-why', '');
    strip.addEventListener(PERSONALISE_ACTION_EVENT, onStrip);
    deps.mount.append(strip);
  }

  const ui: ControlUi = {
    onboard({ store, kiosk }) {
      const dialog: SsOnboard = deps.doc.createElement('ss-onboard');
      const back = opener(deps.doc, strip);
      host.append(dialog);
      let state = startOnboarding(store, kiosk === true);
      dialog.view = viewOf(state, deps.sample);
      return new Promise<OnboardResult | null>((resolve) => {
        const finish = (result: OnboardResult | null): void => {
          dialog.close();
          dialog.remove();
          giveFocusBack(deps.doc, back);
          resolve(result);
        };
        dialog.addEventListener(ONBOARD_INTENT_EVENT, (event) => {
          const step = stepOnboarding(state, (event as CustomEvent<OnboardIntent>).detail);
          if (step.kind === 'cancel') finish(null);
          else if (step.kind === 'done') finish(step.result);
          else {
            state = step.state;
            dialog.view = viewOf(state, deps.sample);
          }
        });
        dialog.show();
      });
    },
    preferences(bridge) {
      const dialog: SsPreferences = deps.doc.createElement('ss-preferences');
      const back = opener(deps.doc, strip);
      takeLook(deps.look, dialog);
      host.append(dialog);
      dialog.view = bridge.view();
      return new Promise<void>((resolve) => {
        const finish = (): void => {
          dialog.close();
          dialog.remove();
          giveFocusBack(deps.doc, back);
          resolve();
        };
        const act = async (intent: PreferencesIntent): Promise<void> => {
          switch (intent.type) {
            case 'mode':
              dialog.view = await bridge.setMode(intent.family);
              return;
            case 'locale':
              dialog.view = await bridge.setLocale(intent.locale);
              return;
            case 'share':
              dialog.view = await bridge.setShare(intent.on);
              return;
            case 'memory':
              dialog.view = await bridge.setMemory(intent.on);
              return;
            case 'pointing':
              dialog.view = await bridge.setPointing(intent.samples);
              return;
            case 'standard-sizes':
              dialog.view = await bridge.clearPointing();
              return;
            case 'forget':
              finish(); // the question is answered: close it first, so the original page's h1 is what ends up focused
              await bridge.forget();
              return;
            case 'close':
              return finish();
          }
        };
        dialog.addEventListener(PREFERENCES_INTENT_EVENT, (event) => void act((event as CustomEvent<PreferencesIntent>).detail));
        dialog.show();
      });
    },
    header(state) {
      if (strip === null) return;
      if (state !== 'off') strip.state = state;
      // A state change is the end of whatever the status line last said, except Forget me's own sentence.
      if (state !== 'none') strip.say('');
    },
    say(notice, family) {
      strip?.say(notice === 'clear' ? '' : copyText(NOTICE_KEY[notice], noticeParams(notice, family)));
    },
  };

  return {
    ui,
    strip,
    why(report) {
      const dialog: SsWhyScreen = deps.doc.createElement('ss-why-screen');
      const back = opener(deps.doc, strip);
      takeLook(deps.look, dialog);
      host.append(dialog);
      dialog.report = report;
      dialog.addEventListener(
        WHY_SCREEN_CLOSE_EVENT,
        () => {
          dialog.close();
          dialog.remove();
          giveFocusBack(deps.doc, back);
        },
        { once: true },
      );
      dialog.show();
    },
    dispose() {
      strip?.removeEventListener(PERSONALISE_ACTION_EVENT, onStrip);
      strip?.remove();
    },
  };
}
