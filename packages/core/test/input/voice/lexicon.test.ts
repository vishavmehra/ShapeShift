// The English lexicon in the core copy table: it loads, it is complete, and the two lists that must
// never overlap do not (a bare yes is never an explicit confirm phrase).
import core from '../../../src/copy/en.json';
import { describe, expect, it } from 'vitest';
import { lexiconFrom } from '../../../src/input/voice/lexicon';
import { tokens } from '../../../src/input/voice/text';
import { buildCopyTable } from '../../../src/text/tables';
import type { CopyTableFile } from '../../../src/types';
import { LEX } from './fixtures';

describe('input.voice.* in copy/en.json', () => {
  it('the whole core table still builds (placeholders, noModel)', () => {
    expect(buildCopyTable(core as unknown as CopyTableFile).ok).toBe(true);
  });

  it('every list is filled', () => {
    for (const [name, list] of Object.entries({ yes: LEX.yes, no: LEX.no, confirm: LEX.confirm, ...LEX.commands, ...LEX.alias })) {
      expect(list.length, name).toBeGreaterThan(0);
    }
    for (const [name, set] of Object.entries({ filler: LEX.filler, question: LEX.question, stop: LEX.stop, last: LEX.last, numberNoise: LEX.numberNoise })) {
      expect(set.size, name).toBeGreaterThan(0);
    }
    expect([...LEX.ordinals.values()].sort()).toEqual([1, 1, 2, 2, 3, 3, 4, 4, 5, 5]);
    expect(LEX.digits.get('two')).toBe(2);
  });

  it('the wh-words, "is", "can" and "does" start a question (models §10B)', () => {
    for (const w of ['what', 'where', 'who', 'why', 'how', 'is', 'can', 'does']) expect(LEX.question.has(w)).toBe(true);
  });

  it('the yes words are the documented ones', () => {
    const yes = LEX.yes.map((p) => p.join(' '));
    for (const w of ['yes', 'yeah', 'yep', 'sure', 'ok']) expect(yes).toContain(w);
  });

  it('no explicit confirm phrase is a yes phrase, and none is a single common word like "ok"', () => {
    const yes = LEX.yes.map((p) => p.join(' '));
    for (const p of LEX.confirm) {
      expect(yes).not.toContain(p.join(' '));
      expect(LEX.stop.has(p[0] ?? '')).toBe(false);
    }
    expect(LEX.confirm.map((p) => p.join(' '))).not.toContain('yes');
  });

  it('a stop word is never inside a confirm phrase, or the confirm could never be heard', () => {
    for (const p of LEX.confirm) expect(p.some((t) => LEX.stop.has(t))).toBe(false);
  });

  it('a missing key is an empty list, never an error', () => {
    const empty = lexiconFrom(() => undefined);
    expect(empty.yes).toEqual([]);
    expect(empty.filler.size).toBe(0);
    expect(empty.ordinals.size).toBe(0);
    expect(tokens('x')).toEqual(['x']);
  });
});
