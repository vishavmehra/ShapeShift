/**
 * The shapes and building blocks of ss-onboard (onboarding by preview, design-doc §9, flow.md S-01).
 * Nodes come from createElement/textContent only (R4); every word is a copy key (R12).
 *
 * A preview is one native <button>: pressing it IS the answer, so a choice costs one tap, one key or
 * one switch press. Its name is its title (aria-labelledby), the one-line hint describes it
 * (aria-describedby), and the miniature that shows how the same step would look is aria-hidden
 * decoration: everything it says is already in the title and hint.
 */
import type { PresetFamily } from '../types/profile';
import type { TapRecord } from './calibrate-parts';
import { copyText } from './catalog-copy';

export type OnboardAnswer = 'screen-reader' | 'standard' | 'large';
export type OnboardPace = 'few' | 'one';
export type OnboardRow = 'look' | 'language' | 'share' | 'store' | 'pointing';

/** How the buttons will be sized for this visitor, in words: measured by the pointing check (a width in cm), or the standard sizes. */
export type PointingView = { readonly kind: 'measured'; readonly cm: number } | { readonly kind: 'standard' };

/** What a person did on a screen. The element sends these; onboarding/flow.ts decides what they mean. */
export type OnboardIntent =
  | { readonly type: 'answer'; readonly value: OnboardAnswer }
  | { readonly type: 'pace'; readonly value: OnboardPace }
  | { readonly type: 'pick-list' }
  | { readonly type: 'pick'; readonly family: PresetFamily }
  | { readonly type: 'continue' }
  | { readonly type: 'retry' }
  | { readonly type: 'tune-skip' }
  | { readonly type: 'tapped'; readonly samples: readonly TapRecord[] }
  | { readonly type: 'back' }
  | { readonly type: 'change'; readonly row: OnboardRow }
  | { readonly type: 'confirm' }
  | { readonly type: 'cancel' };

/** Resolved words for the miniatures: the real step's own labels where the site gives them. */
export interface OnboardSample {
  readonly choices?: readonly string[];
  readonly fields?: readonly string[];
}

export type OnboardView =
  | { readonly screen: 'choose'; readonly sample?: OnboardSample }
  | { readonly screen: 'pace'; readonly sample?: OnboardSample }
  | { readonly screen: 'pick'; readonly family: PresetFamily | '' }
  /** The optional pointing check (<ss-calibrate>). */
  | { readonly screen: 'tune' }
  /** The check's result in words, with "Try again" and "Continue". */
  | { readonly screen: 'tuned'; readonly pointing: PointingView }
  | {
      readonly screen: 'summary';
      readonly family: PresetFamily;
      /** The chosen language (a profile locale), or null for the site's own. */
      readonly locale: string | null;
      readonly share: boolean;
      readonly memory: boolean;
      /** The browser cannot store anything: the "keep on this device" line says so and cannot be changed. */
      readonly storeUnavailable: boolean;
      /** Shared-computer mode: nothing is kept on this device, and that is not a choice here either. */
      readonly kiosk: boolean;
      /** How the buttons will be sized; null for a mode with no pointing (screen reader friendly), which has no such line. */
      readonly pointing: PointingView | null;
      /** Which Change button to focus after a redraw; none means the heading. */
      readonly focus?: OnboardRow;
    };

/**
 * The languages a visitor can pick, each named in its own (copy keys lang.*, the same in every table). `locale` is what the
 * profile keeps as `language.read`; `lang` is the attribute a screen reader needs on the name (WCAG 3.1.2). Nothing here reads
 * the browser's language: a visitor who never picks gets the site's own (NEW-15).
 */
export const LANGUAGES = [
  { locale: 'en-IN', lang: 'en', name: 'lang.en' },
  { locale: 'hi-IN', lang: 'hi', name: 'lang.hi' },
] as const;
export type Language = (typeof LANGUAGES)[number];

/** The language for a profile locale; none (null) is the site's own, English. */
export const languageFor = (locale: string | null): Language => LANGUAGES.find((l) => l.locale === locale) ?? LANGUAGES[0];

/** The language after this one (a Change on the summary goes round the list). */
export function nextLocale(locale: string | null): string {
  const at = LANGUAGES.indexOf(languageFor(locale));
  return (LANGUAGES[(at + 1) % LANGUAGES.length] ?? LANGUAGES[0]).locale;
}

export const MODE_COPY: Readonly<Record<PresetFamily, string>> = {
  lean: 'mode.lean',
  'large-simple': 'mode.large_simple',
  'one-step': 'mode.one_step',
};

export function el<K extends keyof HTMLElementTagNameMap>(tag: K, className?: string, text?: string): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className !== undefined) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

/** A catalog button that reports `intent` (data-intent="type" or "type:arg") when pressed. */
export function intentButton(label: string, intent: string, variant: 'primary' | 'secondary' = 'secondary'): HTMLElement {
  const button = document.createElement('ss-button');
  button.setAttribute('label', label);
  button.setAttribute('variant', variant);
  button.dataset['intent'] = intent;
  return button;
}

export function parseIntent(raw: string): OnboardIntent | null {
  const [type, arg = ''] = raw.split(':');
  switch (type) {
    case 'answer':
      return arg === 'screen-reader' || arg === 'standard' || arg === 'large' ? { type, value: arg } : null;
    case 'pace':
      return arg === 'few' || arg === 'one' ? { type, value: arg } : null;
    case 'change':
      return arg === 'look' || arg === 'language' || arg === 'share' || arg === 'store' || arg === 'pointing' ? { type, row: arg } : null;
    case 'pick-list':
    case 'continue':
    case 'retry':
    case 'back':
    case 'confirm':
    case 'cancel':
      return { type };
    default:
      return null;
  }
}

type Look = 'lean' | 'large' | 'few' | 'one';

function mini(look: Look, sample: OnboardSample | undefined): HTMLElement {
  const box = el('span', 'ss-onboard-mini');
  box.dataset['look'] = look;
  box.setAttribute('aria-hidden', 'true');
  const choices = sample?.choices ?? [1, 2, 3].map((n) => copyText(`onboard.sample.choice${n}`));
  const fields = sample?.fields ?? [1, 2, 3].map((n) => copyText(`onboard.sample.field${n}`));
  if (look === 'lean' || look === 'large') {
    for (const text of choices.slice(0, 3)) box.append(el('span', 'ss-onboard-mini-row', text));
    return box;
  }
  if (look === 'one') box.append(el('span', 'ss-onboard-mini-step', copyText('onboard.sample.step')));
  for (const text of look === 'one' ? fields.slice(0, 1) : fields.slice(0, 3)) {
    box.append(el('span', 'ss-onboard-mini-label', text), el('span', 'ss-onboard-mini-input'));
  }
  box.append(el('span', 'ss-onboard-mini-next', copyText('onboard.sample.next')));
  return box;
}

/** One answer: a button holding the miniature, the name and the hint; its name is its visible words (WCAG 2.5.3). `look` null: words only. */
export function preview(intent: string, nameKey: string, hintKey: string, look: Look | null, sample?: OnboardSample): HTMLLIElement {
  const button = el('button', 'ss-onboard-preview');
  button.type = 'button';
  button.dataset['intent'] = intent;
  const name = el('span', 'ss-onboard-name', copyText(nameKey));
  const hint = el('span', 'ss-onboard-hint', copyText(hintKey));
  button.append(...(look === null ? [] : [mini(look, sample)]), name, hint);
  const item = el('li');
  item.append(button);
  return item;
}

/** One summary line: its label, its value and a button that changes it (WCAG 2.5.3: the visible words name it). */
export function summaryRow(row: OnboardRow, label: string, value: string, hint: string, changeable: boolean, lang?: string): HTMLElement {
  const group = el('div', 'ss-onboard-row');
  const term = el('dt', 'ss-onboard-term', label);
  const detail = el('dd', 'ss-onboard-value');
  const current = el('span', 'ss-onboard-current', value);
  if (lang !== undefined) current.lang = lang; // a language's name is read in that language
  detail.append(current, el('span', 'ss-onboard-note', hint));
  if (changeable) detail.append(intentButton(copyText('onboard.change', [label]), `change:${row}`));
  group.append(term, detail);
  return group;
}

export const yesNo = (on: boolean): string => copyText(on ? 'value.yes' : 'value.no');

/** The pointing result as a sentence part: "About 1.9 cm wide" or "Standard sizes". */
export const pointingWords = (view: PointingView): string =>
  view.kind === 'measured' ? copyText('pointing.measured', [String(view.cm)]) : copyText('pointing.standard');
