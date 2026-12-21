/**
 * The words of the "why this screen looks like this" report: a LayoutWhy (types/why.ts) in,
 * resolved sentences out. Pure apart from the copy table. Every sentence is a copy key (R12);
 * nothing here writes a number or a word of its own, and nothing is stored, logged or sent (R6).
 *
 * Wording is neutral: the pointer band reads "sized for how you tap", the time is "a calculation,
 * not a measurement of you", and no line says what a person can or cannot do. One key per case
 * (`.one` / `.many`, `.cards` / `.list`) because the copy tables have no plural rules.
 */
import type { LayoutWhy, WhyRejection } from '../types/why';
import { copyText } from './catalog-copy';

export interface WhyGroup {
  /** Used to build an id; stable across languages. */
  readonly id: 'layout' | 'size' | 'rejected';
  readonly label: string;
  readonly items: readonly string[];
}

export interface WhyLines {
  readonly groups: readonly WhyGroup[];
  readonly estimate: string;
}

/** The two components a choice rejection can name (layout/nodes.ts COMPONENT). */
const CHOICE_KEY: Readonly<Record<string, string>> = {
  'ss-choice-cards': 'why.rejected.choice.cards',
  'ss-choice-list': 'why.rejected.choice.list',
};

const num = (n: number): string => String(n);

function rejection(r: WhyRejection): string | null {
  const reason = copyText(`why.reason.${r.reason}`);
  switch (r.kind) {
    case 'target':
      return `${copyText('why.rejected.target', [num(r.px)])} ${reason}`;
    case 'pages':
      return `${r.count > 1 ? copyText('why.rejected.pages.many', [num(r.count)]) : copyText('why.rejected.pages.one')} ${reason}`;
    case 'choice': {
      const key = CHOICE_KEY[r.component];
      return key === undefined ? null : `${copyText(key)} ${reason}`;
    }
  }
}

/**
 * `presetName` is the visitor's own setting name, already resolved by the caller (the report
 * holds only the preset id). Without it the preset line is left out.
 */
export function whyLines(why: LayoutWhy, presetName: string): WhyLines {
  const { structural: s, target: t } = why;
  // A limit of one is "one thing at a time", which the chunking line already says.
  const limit =
    why.chunkLimit === null
      ? [copyText('why.limit.none')]
      : why.chunkLimit > 1
        ? [copyText('why.limit.some', [num(why.chunkLimit)])]
        : [];
  const layout = [
    ...(why.preset !== undefined && presetName !== '' ? [copyText('why.preset', [presetName])] : []),
    copyText(`why.chunking.${s.chunking}`),
    copyText(`why.choice.${s.choice}`),
    copyText(`why.nav.${s.nav}`),
    copyText(`why.modality.${s.modality}`),
    copyText(s.scan ? 'why.scan.on' : 'why.scan.off'),
    ...limit,
    copyText(why.pages > 1 ? 'why.pages.many' : 'why.pages.one', [num(why.pages)]),
  ];
  const size = [
    copyText('why.target.size', [num(t.px)]),
    copyText(t.floorFrom === 'raised' ? 'why.target.floor.raised' : 'why.target.floor.preset'),
    copyText('why.target.gap', [num(t.gapPx)]),
    copyText(`why.pointer.${t.pointer}`),
  ];
  const rejected = why.rejected.flatMap((r) => rejection(r) ?? []);
  return {
    groups: [
      { id: 'layout', label: copyText('why.group.layout'), items: layout },
      { id: 'size', label: copyText('why.group.size'), items: size },
      ...(rejected.length > 0 ? [{ id: 'rejected', label: copyText('why.group.rejected'), items: rejected } as const] : []),
    ],
    estimate:
      why.estimateS > 1
        ? copyText('why.estimate.many', [num(why.estimateS)])
        : copyText('why.estimate.one'),
  };
}
