// why-lines: every case of a LayoutWhy finds its copy key, the `why.*` copy is well formed and
// neutral, and the lines state no number the report did not hold (R6, R12).
import { describe, expect, it } from 'vitest';
import en from '../../src/copy/en.json';
import { whyLines } from '../../src/catalog/why-lines';
import { buildCopyTable } from '../../src/text/tables';
import type { CopyTableFile } from '../../src/types';
import type { LayoutWhy, WhyRejection } from '../../src/types/why';

const BASE: LayoutWhy = {
  v: 1,
  step: 'room',
  preset: 'large-simple',
  classId: 'C3',
  structural: { chunking: 'few', choice: 'cards', nav: 'linear', modality: 'visual', scan: false },
  chunkLimit: 3,
  pages: 2,
  target: { px: 64, floorPx: 56, floorFrom: 'raised', gapPx: 16, pointer: 'slower' },
  estimateS: 42,
  rejected: [],
};

const REJECTIONS: readonly WhyRejection[] = [
  { kind: 'target', px: 56, reason: 'floor' },
  { kind: 'target', px: 72, reason: 'cost' },
  { kind: 'pages', count: 1, reason: 'limit' },
  { kind: 'pages', count: 2, reason: 'cost' },
  { kind: 'choice', component: 'ss-choice-cards', reason: 'invariant' },
  { kind: 'choice', component: 'ss-choice-cards', reason: 'catalog' },
  { kind: 'choice', component: 'ss-choice-list', reason: 'catalog' },
];

/** One report per value of every field that picks a key. */
function everyCase(): LayoutWhy[] {
  const out: LayoutWhy[] = [];
  for (const chunking of ['one', 'few', 'all'] as const)
    for (const choice of ['cards', 'list'] as const)
      for (const nav of ['linear', 'free'] as const)
        for (const modality of ['visual', 'conversational'] as const)
          for (const scan of [true, false])
            for (const pointer of ['faster', 'typical', 'slower'] as const)
              for (const floorFrom of ['preset', 'raised'] as const)
                for (const [chunkLimit, pages, estimateS] of [[null, 1, 1], [1, 3, 2], [3, 2, 42]] as const)
                  out.push({
                    ...BASE,
                    structural: { chunking, choice, nav, modality, scan },
                    chunkLimit,
                    pages,
                    estimateS,
                    target: { ...BASE.target, pointer, floorFrom },
                    rejected: REJECTIONS,
                  });
  return out;
}

const textOf = (w: LayoutWhy, name = 'Large and simple'): string[] => {
  const { groups, estimate } = whyLines(w, name);
  return [...groups.flatMap((g) => [g.label, ...g.items]), estimate];
};

describe('whyLines', () => {
  it('finds a copy key for every case: no line is a key that is missing from the table', () => {
    for (const w of everyCase()) for (const line of textOf(w)) expect(line).not.toMatch(/\bwhy\.[a-z]/);
  });

  it('states no number the report did not hold, and no token is left unfilled', () => {
    for (const w of everyCase()) {
      const held = new Set(
        [w.chunkLimit, w.pages, w.estimateS, w.target.px, w.target.gapPx, ...w.rejected.flatMap((r) => ('px' in r ? [r.px] : 'count' in r ? [r.count] : []))].map(String),
      );
      for (const line of textOf(w)) {
        expect(line).not.toMatch(/[⟦⟧]/u);
        for (const n of line.match(/\d+/g) ?? []) expect(held.has(n)).toBe(true);
      }
    }
  });

  it('leaves the preset line out without a name or without a preset in the report', () => {
    const { preset, ...noPreset } = BASE;
    void preset;
    expect(textOf(BASE, '').some((l) => l.startsWith('Your setting'))).toBe(false);
    expect(textOf(noPreset, 'Large and simple').some((l) => l.startsWith('Your setting'))).toBe(false);
    expect(textOf(BASE).some((l) => l === 'Your setting: Large and simple.')).toBe(true);
  });

  it('leaves out the rejected group when nothing was rejected, and a component it does not know', () => {
    expect(whyLines(BASE, '').groups.map((g) => g.id)).toEqual(['layout', 'size']);
    const odd: LayoutWhy = { ...BASE, rejected: [{ kind: 'choice', component: 'ss-not-a-choice' as never, reason: 'catalog' }] };
    expect(whyLines(odd, '').groups.map((g) => g.id)).toEqual(['layout', 'size']);
  });
});

describe('the why.* copy', () => {
  const copy = en as unknown as Readonly<Record<string, { text: string }>>;
  const keys = Object.keys(copy).filter((k) => k.startsWith('why.'));

  it('passes the same table checks as every copy file (tokens match params)', () => {
    expect(keys.length).toBeGreaterThan(30);
    const result = buildCopyTable(en as unknown as CopyTableFile);
    expect(result.ok).toBe(true);
  });

  it('is neutral: no word that ranks, scores or names a limit of the person', () => {
    const words = /\b(slow|slower|fast|faster|poor|weak|bad|better|worse|score|rating|ability|disab\w*|impair\w*|difficult\w*|struggl\w*|mistake\w*|error\w*|fail\w*|can ?not|unable)\b/i;
    for (const key of keys) {
      const entry = copy[key];
      expect(entry?.text ?? '', key).not.toMatch(words);
    }
  });

  it('no report text names a model, a measurement of the person or a profile', () => {
    for (const key of keys) {
      const entry = copy[key];
      expect(entry?.text ?? '', key).not.toMatch(/\b(profile|diagnos\w*|AI|model)\b/);
    }
  });
});
