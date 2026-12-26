// The words of the debug panel (T-696), all from the core copy table (`debug.panel.*`; R12). The labels of the facts themselves (`step`, `phase`,
// `planHash`, `sig`...) are the field names of FlowState and AuditRecord that a developer greps for, so they are data names and not words: they come
// from the facts' own keys, never from here. If any key is missing the panel is not drawn at all (a string is never made up).
import type { ReplayRefusal } from './replay';

export interface PanelWords {
  readonly title: string;
  readonly flow: string;
  readonly screen: string;
  readonly audit: string;
  readonly replay: string;
  /** Shown where a fact has no value (no screen yet, no signed record). */
  readonly none: string;
  readonly open: string;
  readonly save: string;
  readonly note: string;
  readonly refused: Readonly<Record<ReplayRefusal, string>>;
}

/**
 * Every copy key the panel reads. The core tables (en, hi) carry them all; a test keeps this list and the tables in step. It is written out in full
 * (no `map`, no spread) so that it has no side effect and a production build can drop it with the panel (test/shell/ext/debug.test.ts).
 */
export const PANEL_KEYS: readonly string[] = [
  'debug.panel.title',
  'debug.panel.flow',
  'debug.panel.screen',
  'debug.panel.audit',
  'debug.panel.replay',
  'debug.panel.none',
  'debug.panel.replay.open',
  'debug.panel.replay.save',
  'debug.panel.replay.note',
  'debug.panel.replay.refused.not_json',
  'debug.panel.replay.refused.not_replay',
  'debug.panel.replay.refused.other_flow',
  'debug.panel.replay.refused.too_long',
];

/** The panel's words from a copy lookup, or null when any is missing. */
export function panelWords(text: (key: string) => string | undefined): PanelWords | null {
  const all = new Map<string, string>();
  for (const key of PANEL_KEYS) {
    const words = text(key);
    if (words === undefined || words === '') return null;
    all.set(key, words);
  }
  const get = (key: string): string => all.get(key) ?? '';
  return {
    title: get('debug.panel.title'),
    flow: get('debug.panel.flow'),
    screen: get('debug.panel.screen'),
    audit: get('debug.panel.audit'),
    replay: get('debug.panel.replay'),
    none: get('debug.panel.none'),
    open: get('debug.panel.replay.open'),
    save: get('debug.panel.replay.save'),
    note: get('debug.panel.replay.note'),
    refused: {
      not_json: get('debug.panel.replay.refused.not_json'),
      not_replay: get('debug.panel.replay.refused.not_replay'),
      other_flow: get('debug.panel.replay.refused.other_flow'),
      too_long: get('debug.panel.replay.refused.too_long'),
    },
  };
}
