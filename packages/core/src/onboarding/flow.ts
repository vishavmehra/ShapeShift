// Onboarding as a state machine (flow.md S-01, S-02), pure. The screens are drawn by <ss-onboard>; this file
// decides what each press means, so the whole path can be walked in a unit test.
//
//   choose  -- screen reader friendly ------------------------> summary   (previews and pointing check skipped, S-01d)
//   choose  -- Standard --------------------------------------> tune
//   choose  -- Large and simple --> pace -- a few / one ------> tune
//   choose  -- choose from a list --> pick -- continue -------> summary   (a preset instead of previews, S-01b)
//   tune    -- Skip --------------------------------------------> summary   (standard sizes)
//   tune    -- the taps ----------------------------------------> tuned     (fit, or "We'll use standard sizes")
//   tuned   -- Continue --> summary ; Try again --> tune
//   summary -- Change (look) ---------------------------------> choose
//   summary -- Change (pointing) -----------------------------> tune
//   summary -- Change (language / share / store) -------------> summary   (toggles in place)
//   any     -- cancel ------------------------------------------> nothing saved (S-01c)
//
// The finished result is a preset, whether to tell other sites (the family tag only), whether to keep it
// only while the page is open, and the fitted pointing if there is one. The tap records themselves are
// fitted and dropped here: no timing, no distance and no free text is ever part of the result.
import { nextLocale, type OnboardIntent, type OnboardRow, type OnboardView } from '../catalog/ss-onboard-parts';
import { fitTaps, pointingFor, withPointer } from '../controller/pointing';
import type { OnboardResult } from '../controller/types';
import { FAMILY_PRESET } from '../profile/family';
import type { PointerAbility, PresetFamily, PresetId } from '../types';

export interface OnboardState {
  readonly screen: OnboardView['screen'];
  /** The chosen mode, once there is one. */
  readonly family: PresetFamily | null;
  /** A finer preset than the family's own (`screen-reader`); null means the family's own. */
  readonly preset: PresetId | null;
  /** The language the visitor picked (a profile locale); null until they do, which means the site's own. Never read from the browser (NEW-15). */
  readonly locale: string | null;
  readonly share: boolean;
  readonly memory: boolean;
  /** The browser cannot store: the "keep on this device" line is a fact, not a choice. */
  readonly storeUnavailable: boolean;
  /** Shared-computer mode: nothing is kept, and the line says so. */
  readonly kiosk: boolean;
  /** The fitted pointing, once the check has made one. */
  readonly pointer: PointerAbility | null;
  /** A mode with a pointer in it: false for screen reader friendly, which has no pointing line and no check. */
  readonly pointable: boolean;
  readonly focus: OnboardRow | null;
}

export type OnboardStep =
  | { readonly kind: 'state'; readonly state: OnboardState }
  | { readonly kind: 'done'; readonly result: OnboardResult }
  | { readonly kind: 'cancel' };

export function startOnboarding(store: { readonly reason: 'chosen' | 'unavailable' | null }, kiosk = false): OnboardState {
  return {
    screen: 'choose',
    family: null,
    preset: null,
    locale: null,
    share: true, // default on, explained on the summary line (privacy.md §5)
    memory: store.reason !== null,
    storeUnavailable: store.reason === 'unavailable',
    kiosk,
    pointer: null,
    pointable: true,
    focus: null,
  };
}

const go = (s: OnboardState, patch: Partial<OnboardState>): OnboardStep => ({ kind: 'state', state: { ...s, focus: null, ...patch } });
const same = (s: OnboardState): OnboardStep => ({ kind: 'state', state: s });
const presetOf = (s: OnboardState): PresetId => s.preset ?? FAMILY_PRESET[s.family ?? 'lean'];

export function stepOnboarding(s: OnboardState, intent: OnboardIntent): OnboardStep {
  if (intent.type === 'cancel') return { kind: 'cancel' };
  switch (s.screen) {
    case 'choose':
      if (intent.type === 'pick-list') return go(s, { screen: 'pick', pointable: true });
      if (intent.type !== 'answer') return same(s);
      if (intent.value === 'large') return go(s, { screen: 'pace', family: 'large-simple', preset: null, pointable: true });
      if (intent.value === 'screen-reader') return go(s, { screen: 'summary', family: 'lean', preset: 'screen-reader', pointer: null, pointable: false });
      return go(s, { screen: 'tune', family: 'lean', preset: null, pointable: true });
    case 'pace':
      if (intent.type === 'back') return go(s, { screen: 'choose' });
      if (intent.type !== 'pace') return same(s);
      return go(s, { screen: 'tune', family: intent.value === 'one' ? 'one-step' : 'large-simple', preset: null });
    case 'pick':
      if (intent.type === 'back') return go(s, { screen: 'choose' });
      if (intent.type === 'pick') return go(s, { screen: 'pick', family: intent.family, preset: null });
      if (intent.type === 'continue' && s.family !== null) return go(s, { screen: 'summary' });
      return same(s);
    case 'tune':
      if (intent.type === 'tune-skip') return go(s, { screen: 'summary' });
      if (intent.type === 'tapped') return go(s, { screen: 'tuned', pointer: fitTaps(intent.samples) });
      return same(s);
    case 'tuned':
      if (intent.type === 'continue') return go(s, { screen: 'summary' });
      if (intent.type === 'retry') return go(s, { screen: 'tune', pointer: null });
      return same(s);
    case 'summary':
      if (intent.type === 'confirm' && s.family !== null) {
        return {
          kind: 'done',
          result: { preset: presetOf(s), locale: s.locale, share: s.share, memory: s.memory || s.storeUnavailable || s.kiosk, pointer: s.pointable ? s.pointer : null },
        };
      }
      if (intent.type !== 'change') return same(s);
      if (intent.row === 'look') return go(s, { screen: 'choose' });
      if (intent.row === 'pointing') return go(s, { screen: 'tune' });
      // ponytail: two languages, so Change goes round them; a third needs a list (a <select>, as My settings has).
      if (intent.row === 'language') return go(s, { locale: nextLocale(s.locale), focus: 'language' });
      if (intent.row === 'share') return go(s, { share: !s.share, focus: 'share' });
      return s.storeUnavailable || s.kiosk ? same(s) : go(s, { memory: !s.memory, focus: 'store' });
  }
}

/** What <ss-onboard> draws for a state. `sample` carries the real step's own labels where the site gives them. */
export function viewOf(s: OnboardState, sample?: Extract<OnboardView, { screen: 'choose' }>['sample']): OnboardView {
  const pointing = pointingFor(presetOf(s), withPointer({}, s.pointer));
  switch (s.screen) {
    case 'choose':
    case 'pace':
      return sample === undefined ? { screen: s.screen } : { screen: s.screen, sample };
    case 'pick':
      return { screen: 'pick', family: s.family ?? '' };
    case 'tune':
      return { screen: 'tune' };
    case 'tuned':
      return { screen: 'tuned', pointing };
    case 'summary':
      return {
        screen: 'summary',
        family: s.family ?? 'lean',
        locale: s.locale,
        share: s.share,
        memory: s.memory,
        storeUnavailable: s.storeUnavailable,
        kiosk: s.kiosk,
        pointing: s.pointable ? pointing : null,
        ...(s.focus === null ? {} : { focus: s.focus }),
      };
  }
}
