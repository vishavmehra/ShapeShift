// A reviewable line diff of two texts (`infer` shows it before anything is written). PURE.
// Longest-common-subsequence over lines: the flow files are a few hundred lines, so the
// quadratic table is small. Output is unified-diff shaped: `-` removed, `+` added, ` ` context.
import { DIFF_CONTEXT_LINES } from './config';

type Op = ' ' | '-' | '+';
interface Line {
  readonly op: Op;
  readonly text: string;
}

function lineOps(a: readonly string[], b: readonly string[]): Line[] {
  const cols = b.length + 1;
  // lcs[i * cols + j] = length of the common subsequence of a[i..] and b[j..]
  const lcs = new Uint32Array((a.length + 1) * cols);
  for (let i = a.length - 1; i >= 0; i -= 1) {
    for (let j = b.length - 1; j >= 0; j -= 1) {
      lcs[i * cols + j] = a[i] === b[j] ? (lcs[(i + 1) * cols + j + 1] ?? 0) + 1 : Math.max(lcs[(i + 1) * cols + j] ?? 0, lcs[i * cols + j + 1] ?? 0);
    }
  }
  const ops: Line[] = [];
  let i = 0;
  let j = 0;
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && a[i] === b[j]) {
      ops.push({ op: ' ', text: a[i] as string });
      i += 1;
      j += 1;
    } else if (j < b.length && (i === a.length || (lcs[i * cols + j + 1] ?? 0) >= (lcs[(i + 1) * cols + j] ?? 0))) ops.push({ op: '+', text: b[j++] as string });
    else ops.push({ op: '-', text: a[i++] as string });
  }
  return ops;
}

/** Changed lines with `context` unchanged lines around them, hunks separated by `@@`. Empty when the texts match. */
export function unifiedDiff(before: string, after: string, context: number = DIFF_CONTEXT_LINES): string[] {
  const split = (t: string): string[] => (t === '' ? [] : t.replace(/\n$/, '').split('\n'));
  const ops = lineOps(split(before), split(after));
  const keep = new Array<boolean>(ops.length).fill(false);
  ops.forEach((o, i) => {
    if (o.op === ' ') return;
    for (let k = Math.max(0, i - context); k <= Math.min(ops.length - 1, i + context); k += 1) keep[k] = true;
  });
  const out: string[] = [];
  let gap = false;
  ops.forEach((o, i) => {
    if (!keep[i]) {
      gap = out.length > 0;
      return;
    }
    if (gap) out.push('@@');
    gap = false;
    out.push(`${o.op}${o.text}`);
  });
  return out;
}
