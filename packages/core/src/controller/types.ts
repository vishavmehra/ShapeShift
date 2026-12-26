// The controller's seams. Everything the controller needs from the page is handed in, so it holds no
// DOM, no storage and no runtime object, and a unit test can drive it with fakes.
import type { TapRecord } from '../catalog/calibrate-parts';
import type { PointingView } from '../catalog/ss-onboard-parts';
import type { ProfileStore, StoreState } from '../profile/store';
import type { Controller, IsoDate, LayoutWhy, NeedsMap, PointerAbility, PresetFamily, PresetId, WhyReport } from '../types';

/**
 * `off`: the kill switch is on, nothing runs. `none`: nothing saved. `saved`: a profile exists and the
 * original page shows. `active`: the shaped page shows. `paused`: the original shows by choice.
 */
export type ControllerState = 'off' | 'none' | 'saved' | 'active' | 'paused';

/** The shaped page, as the page's glue exposes it. */
export interface ShapedSite {
  /**
   * Starts the shaped page if it has not started, or changes it, and shows it. `needs` are the visitor's measured values
   * (the pointing check), for `deriveFor(mode, needs)`. When the page is already running, the step on screen is drawn
   * again in the new look with every answer kept (flow.md S-50). Focus lands on the new h1. Rejects: the shell failed open.
   */
  show(mode: PresetFamily, needs?: NeedsMap): Promise<void>;
  /** The original page (Show original, Forget me, fail open). Focus lands on the original h1. */
  hide(): void;
  /** Puts focus on the shaped page's h1 again. Called when "My settings" closes after it changed the look (flow.md S-50). */
  focusHeading?(): void;
  /**
   * The profile's share setting: whether the name of the look may be told to a site this page calls on (privacy.md §5, R6).
   * Called with the saved value before every `show`, and when the visitor changes it while the look is on. A page that tells
   * no other site anything (the hotel) has no use for it and leaves it out.
   */
  share?(on: boolean): void;
}

/** What a visitor settled on in onboarding. */
export interface OnboardResult {
  readonly preset: PresetId;
  /** The language the visitor picked (a profile locale such as `hi-IN`), or null: the site's own. */
  readonly locale: string | null;
  readonly share: boolean;
  /** Keep it only while this page is open. */
  readonly memory: boolean;
  /** The fitted pointing from the optional check; null when it was skipped, did not fit, or the mode has no pointer. */
  readonly pointer: PointerAbility | null;
}

/**
 * A sentence for the header's status line. `returning` names the mode ("Using your settings: Large and simple.");
 * `paused`, `resumed` and `fail_open` say what just happened to the page (flow.md §14), so a screen reader hears it.
 * `kiosk_warn` is the shared-computer countdown's warning (controller/kiosk.ts).
 */
export type Notice = 'forgot' | 'forgot_partial' | 'memory' | 'clear' | 'returning' | 'paused' | 'resumed' | 'fail_open' | 'kiosk_warn';

/** What the last change in the settings panel was; the panel says it in its own status line ("What changed"). */
export type SettingChange = '' | 'look' | 'language' | 'share' | 'store' | 'pointing';

/** What the settings panel shows. No ability numbers, no personal values: the pointing check is shown as a size in words. */
export interface SettingsView {
  readonly family: PresetFamily;
  /** The preset itself, which can be finer than the mode (`screen-reader`); its name is a copy key. */
  readonly preset: PresetId;
  /** The chosen language (a profile locale), or null for the site's own. */
  readonly locale: string | null;
  readonly share: boolean;
  readonly memory: boolean;
  readonly unavailable: boolean;
  /** Shared-computer mode: nothing is kept, and the panel has no choice to make about it. */
  readonly kiosk: boolean;
  readonly updated: IsoDate | '';
  readonly why: LayoutWhy | null;
  /** How the buttons are sized; null for a preset with no pointer line (screen reader friendly). */
  readonly pointing: PointingView | null;
  readonly changed: SettingChange;
}

/** What the settings panel may ask for. Each returns the view as it now is. */
export interface SettingsBridge {
  view(): SettingsView;
  setMode(family: PresetFamily): Promise<SettingsView>;
  /** The language pages are shown in (a profile locale); the page behind redraws in it, answers kept. */
  setLocale(locale: string): Promise<SettingsView>;
  setShare(on: boolean): Promise<SettingsView>;
  setMemory(on: boolean): Promise<SettingsView>;
  /** Fits the tap records of a pointing check and keeps the result; a poor fit keeps the standard sizes (the view says which). */
  setPointing(samples: readonly TapRecord[]): Promise<SettingsView>;
  /** "Use standard sizes": takes the measured pointing out. */
  clearPointing(): Promise<SettingsView>;
  /** Deletes everything (the panel has asked "are you sure" already). True when the browser confirmed it all. */
  forget(): Promise<boolean>;
}

/** The visitor-facing screens. onboarding/ builds the real one from the catalog; tests use a fake. */
export interface ControlUi {
  /** Runs onboarding. Resolves with the choice, or `null` when the visitor cancelled (nothing is saved). */
  onboard(input: { readonly store: StoreState; readonly kiosk?: boolean }): Promise<OnboardResult | null>;
  /** Shows "My settings"; resolves when it is closed. */
  preferences(bridge: SettingsBridge): Promise<void>;
  /** The header strip for a state. */
  header(state: ControllerState): void;
  say(notice: Notice, family?: PresetFamily): void;
}

export interface ControllerDeps {
  readonly store: ProfileStore;
  readonly site: ShapedSite;
  readonly ui: ControlUi;
  /** `Controller.explain()`: the plan's source, hash and audit result. No personal data. */
  readonly explain: () => WhyReport;
  /** The current screen's layout reasons, for the settings panel. Absent: the panel has no "why" section. */
  readonly layoutWhy?: () => LayoutWhy | null;
  /** Clears the vault, the plan cache and session state (controller/wipe.ts `createWiper`). Runs on Forget me. */
  readonly wipe?: () => void;
  /** Shared-computer mode: nothing is ever written to this device, and the panel offers no choice about it. */
  readonly kiosk?: boolean;
  /** `location.search`, for the kill switch. */
  readonly search?: string;
  readonly now?: () => Date;
}

/** The public Controller (api-contracts §9) plus what the header and the panels need. */
export interface ShapeShiftController extends Controller {
  readonly state: ControllerState;
  /** Reads the saved profile and sets the header. Applies nothing: a returning visitor presses "Use my settings". */
  init(): Promise<ControllerState>;
  /** "My settings". */
  preferences(): Promise<void>;
  /**
   * The shell has put the original page back by itself (its own fail-open) while this was showing the visitor's look: follow it.
   * The state becomes `paused`, so the strip offers "Back to my version", and nothing is said: the shell has already said what
   * happened once (`status.fail_open`), and a second sentence on top of it would be read out twice. Does nothing in any other state.
   */
  shellStopped(): void;
  /** Forget me; resolves true when everything was deleted. `forget()` is the same without the answer. */
  forgetAll(): Promise<boolean>;
  onState(listener: (state: ControllerState) => void): () => void;
}
