/**
 * The building blocks of <ss-preferences>: one line of "My settings" per saved value (what it is, what it is
 * now, where it came from) with a Change button beside it (design-doc §18, privacy.md §7, flow.md S-50).
 *
 * Change is a disclosure: a native button with aria-expanded that shows the one control that edits that line,
 * right under it. The control applies at once (the page behind redraws, answers kept) and the panel's own
 * status line says what changed. The button's visible words name the line ("Change How this page looks"),
 * so its accessible name is its visible text (WCAG 2.5.3). Nodes come from createElement/textContent only (R4).
 */
import type { LayoutWhy } from '../types/why';
import type { PresetFamily } from '../types/profile';
import { copyText } from './catalog-copy';
import { uniqueId } from './field-parts';
import { el, languageFor, MODE_COPY, yesNo, type PointingView } from './ss-onboard-parts';

export type RowKey = 'look' | 'language' | 'pointing' | 'share' | 'store';

export interface SettingRow {
  readonly key: RowKey;
  readonly group: HTMLElement;
  readonly term: HTMLElement;
  readonly current: HTMLElement;
  readonly source: HTMLElement;
  /** Hidden when the value is a fact the visitor cannot change (this browser cannot store). */
  readonly change: HTMLButtonElement;
  readonly editor: HTMLElement;
}

export function settingRow(key: RowKey, editor: HTMLElement): SettingRow {
  const id = uniqueId(`ss-prefs-edit-${key}`);
  const group = el('div', 'ss-prefs-row');
  const term = el('dt', 'ss-prefs-term');
  const detail = el('dd', 'ss-prefs-value');
  const current = el('span', 'ss-prefs-current');
  const source = el('span', 'ss-prefs-source');
  const change = el('button', 'ss-prefs-change');
  change.type = 'button';
  change.dataset['change'] = key;
  change.setAttribute('aria-expanded', 'false');
  change.setAttribute('aria-controls', id);
  editor.id = id;
  editor.hidden = true;
  editor.classList.add('ss-prefs-editor');
  detail.append(current, source, change, editor);
  group.append(term, detail);
  return { key, group, term, current, source, change, editor };
}

/** A line with nothing to change (the date it was last changed). Built once; `fillPlain` updates it so focus is never disturbed. */
export function plainRow(): HTMLElement {
  const group = el('div', 'ss-prefs-row');
  const detail = el('dd', 'ss-prefs-value');
  detail.append(el('span', 'ss-prefs-current'));
  group.append(el('dt', 'ss-prefs-term'), detail);
  return group;
}

export function fillPlain(group: HTMLElement, term: string, value: string): void {
  const label = group.querySelector('.ss-prefs-term');
  const current = group.querySelector('.ss-prefs-current');
  if (label !== null) label.textContent = term;
  if (current !== null) current.textContent = value;
  group.hidden = value === '';
}

/** Shows or hides a line's editor, and keeps its button's aria-expanded true to it. Returns whether it is now open. */
export function toggleEditor(row: SettingRow, open?: boolean): boolean {
  const next = open ?? Boolean(row.editor.hidden); // hidden now means it opens
  row.editor.hidden = !next;
  row.change.setAttribute('aria-expanded', String(next));
  return next;
}

export interface PreferencesView {
  readonly family: PresetFamily;
  /** The preset id; a finer one than the mode's own is shown by its own name (`preset.<id>.name`). */
  readonly preset: string;
  /** The chosen language (a profile locale), or null for the site's own. */
  readonly locale: string | null;
  readonly share: boolean;
  /** The visitor chose memory-only. */
  readonly memory: boolean;
  /** The browser cannot store anything: memory-only is a fact, not a choice. */
  readonly unavailable: boolean;
  /** Shared-computer mode: nothing is kept, and there is no choice to make. */
  readonly kiosk: boolean;
  /** `YYYY-MM-DD`, or "" when nothing is saved yet. */
  readonly updated: string;
  readonly why: LayoutWhy | null;
  /** How the buttons are sized; null for a preset with no pointer line. */
  readonly pointing: PointingView | null;
  /** The line the last change was on, for the status line; "" for none. */
  readonly changed: '' | RowKey;
}

/** The three presets that are a mode's own (steward/presets.ts DEFAULT_PRESET_ID and the two families): named by the mode, not by a preset name. A test keeps this equal to profile/family FAMILY_PRESET. */
export const MODE_OWN_PRESETS: readonly string[] = ['keyboard-fast', 'large-simple', 'one-step'];

export interface Check {
  readonly box: HTMLElement;
  readonly input: HTMLInputElement;
  readonly label: HTMLLabelElement;
  readonly hint: HTMLParagraphElement;
}


/** One native checkbox with its label and its hint, wired by id (the controller reads `dataset.key`). */
export function checkbox(key: 'share' | 'memory'): Check {
  const id = uniqueId(`ss-prefs-${key}`);
  const input = el('input');
  input.type = 'checkbox';
  input.id = id;
  input.dataset['key'] = key;
  const label = el('label');
  label.htmlFor = id;
  const hint = el('p', 'ss-prefs-hint');
  hint.id = `${id}-hint`;
  input.setAttribute('aria-describedby', hint.id);
  const box = el('div', 'ss-prefs-check');
  box.append(input, label, hint);
  return { box, input, label, hint };
}

/** The look's name in words: the mode's name, or the finer preset's own name. */
export function lookName(view: PreferencesView): string {
  return MODE_OWN_PRESETS.includes(view.preset) ? copyText(`${MODE_COPY[view.family]}.name`) : copyText(`preset.${view.preset.replaceAll('-', '_')}.name`);
}

/** "What changed": the sentence for the status line after the last change; "" when nothing changed. */
export function changedWords(view: PreferencesView): string {
  switch (view.changed) {
    case 'look':
      return copyText('prefs.changed.look', [lookName(view)]);
    case 'language':
      return copyText('prefs.changed.language', [copyText(languageFor(view.locale).name)]);
    case 'share':
      return copyText('prefs.changed.share', [yesNo(view.share)]);
    case 'store':
      return copyText(view.memory ? 'prefs.changed.store.off' : 'prefs.changed.store.on');
    case 'pointing':
      return view.pointing === null ? '' : copyText(`prefs.changed.pointing.${view.pointing.kind}`, view.pointing.kind === 'measured' ? [String(view.pointing.cm)] : undefined);
    case '':
      return '';
  }
}
