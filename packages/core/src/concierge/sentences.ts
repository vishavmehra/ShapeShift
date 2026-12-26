// Splits a streamed answer into sentences and the one SUGGEST line (prompts §3.4). PURE.
// A sentence is handed over only when it is surely finished: a decimal point can arrive as its own
// chunk ("₹4." then "500"), and "Rs." can arrive before the amount, so the last sentence waits until
// the next one has started (its first letter is a capital, or a letter of a script without case), or
// until `flush()`. `Intl.Segmenter` does the splitting, as the prompt contract says; a browser without
// it falls back to full stops. A full stop followed by a lower-case letter or a digit never ends a
// sentence, so the result does not depend on where the stream was cut into chunks.
import { MODEL_TEXT_MAX_CHARS } from '../config/thresholds';

export type Part =
  | { readonly kind: 'sentence'; readonly text: string }
  | { readonly kind: 'suggest'; readonly id: string };

export interface Splitter {
  /** Add streamed text; returns the sentences it finished. */
  feed(delta: string): Part[];
  /** The stream ended: everything left is a sentence. */
  flush(): Part[];
}

/** The model is told to end with exactly one line "SUGGEST: <step-id>". */
const SUGGEST_LINE = /^SUGGEST\s*:\s*([A-Za-z0-9_.-]{1,64})$/i;
const NEWLINE = /\r\n|\r|\n/u;
/** A new sentence starts with a capital, or with a letter of a script that has no case (Devanagari). */
const STARTS_SENTENCE = /^\s*[\p{Lu}\p{Lt}\p{Lo}]/u;

export function createSplitter(locale: string): Splitter {
  const segmenter =
    typeof Intl.Segmenter === 'function' ? new Intl.Segmenter(locale, { granularity: 'sentence' }) : null;
  const sentences = (text: string): string[] => {
    const raw =
      segmenter !== null
        ? Array.from(segmenter.segment(text), (s) => s.segment)
        : (text.match(/[^.!?।…]+[.!?।…]*\s*/gu) ?? [text]);
    return raw.reduce<string[]>((out, seg) => {
      const last = out.length - 1;
      if (last >= 0 && !STARTS_SENTENCE.test(seg)) out[last] = `${out[last] ?? ''}${seg}`;
      else out.push(seg);
      return out;
    }, []);
  };
  const sentence = (text: string): Part[] => (text.trim() === '' ? [] : [{ kind: 'sentence', text: text.trim() }]);
  /** One whole line: the SUGGEST line, or its sentences. */
  const line = (text: string): Part[] => {
    const hit = SUGGEST_LINE.exec(text.trim());
    return hit?.[1] !== undefined
      ? [{ kind: 'suggest', id: hit[1].replace(/\.+$/, '') }] // "SUGGEST: review." still means review
      : sentences(text).flatMap(sentence);
  };
  /** The start of a line that may still turn into "SUGGEST:": wait for the rest of it. */
  const mayBeSuggest = (text: string): boolean => {
    const start = text.trimStart().toLowerCase();
    return start !== '' && ('suggest:'.startsWith(start) || start.startsWith('suggest'));
  };

  let buffer = '';
  function take(final: boolean): Part[] {
    const out: Part[] = [];
    for (let m = NEWLINE.exec(buffer); m !== null; m = NEWLINE.exec(buffer)) {
      out.push(...line(buffer.slice(0, m.index)));
      buffer = buffer.slice(m.index + m[0].length);
    }
    if (final) {
      out.push(...line(buffer));
      buffer = '';
      return out;
    }
    if (mayBeSuggest(buffer)) return out;
    const done = sentences(buffer);
    let open = done.pop() ?? '';
    // So long that no sentence of ours could be this one (and the buffer stays small); otherwise it may go on.
    if (open.length > MODEL_TEXT_MAX_CHARS) {
      done.push(open);
      open = '';
    }
    for (const s of done) out.push(...sentence(s));
    buffer = open;
    return out;
  }

  return {
    feed(delta) {
      buffer += delta;
      return take(false);
    },
    flush: () => take(true),
  };
}
