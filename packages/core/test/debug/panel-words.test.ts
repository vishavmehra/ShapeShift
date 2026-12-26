// The panel's words (debug/panel-words.ts; T-696): every key is in the core tables (en and hi); one missing key means no panel (never a made-up word).
import { describe, expect, it } from 'vitest';
import en from '../../src/copy/en.json';
import hi from '../../src/copy/hi.json';
import { PANEL_KEYS, panelWords } from '../../src/debug/panel-words';

const table = (file: Record<string, unknown>) => (key: string): string | undefined => (file[key] as { text?: string } | undefined)?.text;

describe('panelWords', () => {
  it.each([['en', en], ['hi', hi]] as const)('the %s table carries every key the panel reads, with words', (_name, file) => {
    const words = panelWords(table(file));
    expect(words).not.toBeNull();
    expect(Object.values(words?.refused ?? {})).toHaveLength(4);
  });

  it('the key list has no duplicate and every key sits under debug.panel.', () => {
    expect(new Set(PANEL_KEYS).size).toBe(PANEL_KEYS.length);
    expect(PANEL_KEYS.every((k) => k.startsWith('debug.panel.'))).toBe(true);
  });

  it.each(PANEL_KEYS.map((k) => [k]))('without %s there is no panel', (missing) => {
    expect(panelWords((key) => (key === missing ? undefined : 'words'))).toBeNull();
  });

  it('an empty word counts as missing', () => {
    expect(panelWords(() => '')).toBeNull();
  });

  it('the English table says what a replay is not allowed to do (R2, R3)', () => {
    expect(panelWords(table(en))?.note).toMatch(/never runs an action and never asks a model/);
  });
});
