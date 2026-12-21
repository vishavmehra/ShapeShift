// Splits peer text that is longer than one block (decision: the mapper splits, the component does
// not, technical-doc §13). Lossless: the chunks are consecutive slices, so joining them gives the
// text back. PURE.

/** Characters that show nothing and that `visible()` leaves as they are. */
const BLANK = /^[ \t\n\p{Zs}]*$/u;
export const isBlank = (s: string): boolean => BLANK.test(s);

/** Never between the halves of a surrogate pair. */
function safeCut(text: string, at: number): number {
  const before = text.charCodeAt(at - 1);
  return before >= 0xd800 && before <= 0xdbff && at > 1 ? at - 1 : at;
}

/** Where to cut `text` (longer than `max`): after a paragraph break, else a line break, else a space, else at `max`. */
function cutAt(text: string, max: number): number {
  const window = text.slice(0, max);
  const paragraph = window.lastIndexOf('\n\n');
  if (paragraph > 0) return paragraph + 2;
  const line = window.lastIndexOf('\n');
  if (line > 0) return line + 1;
  const space = Math.max(window.lastIndexOf(' '), window.lastIndexOf('\t'));
  if (space > 0) return space + 1;
  return safeCut(text, max);
}

/** Consecutive slices of `text`, each at most `max` UTF-16 units; `[]` for an empty text. */
export function chunkText(text: string, max: number): string[] {
  const out: string[] = [];
  let rest = text;
  while (rest.length > max) {
    const cut = cutAt(rest, max);
    out.push(rest.slice(0, cut));
    rest = rest.slice(cut);
  }
  if (rest !== '') out.push(rest);
  return out;
}
