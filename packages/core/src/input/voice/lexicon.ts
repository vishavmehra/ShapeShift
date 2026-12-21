// The words voice understands, read from the copy table (`input.voice.*` in copy/<locale>.json), so a
// locale brings its own and no English word sits in code. Each entry is a `|` list; a phrase inside it
// is words with spaces. A missing key is an empty list: the matcher then understands fewer words and
// never more (a missing yes list means no spoken yes, and the buttons still work).
import { tokens } from './text';

export type Phrases = ReadonlyArray<readonly string[]>;

export interface Lexicon {
  /** Words that carry no meaning in a command ("the", "please", "choose"). Dropped from both sides before scoring. */
  readonly filler: ReadonlySet<string>;
  /** A transcript starting with one of these is a question for the Concierge. */
  readonly question: ReadonlySet<string>;
  /** A whole answer that means yes or no to our "Did you mean" question. Never used on a confirm dialog. */
  readonly yes: Phrases;
  readonly no: Phrases;
  /** One of these words anywhere in an answer to a confirm dialog means stop. */
  readonly stop: ReadonlySet<string>;
  /** Extra whole phrases that confirm a dialog, besides its own visible accept label. Never a bare yes. */
  readonly confirm: Phrases;
  readonly commands: { readonly help: Phrases; readonly repeat: Phrases; readonly pause: Phrases };
  /** Other ways to say a control we can see, by what it does. Never used for a write or an irreversible control. */
  readonly alias: { readonly back: Phrases; readonly more: Phrases; readonly primary: Phrases };
  /** "two" to 2. */
  readonly digits: ReadonlyMap<string, number>;
  /** "first" or "1st" to 1, up to 5. */
  readonly ordinals: ReadonlyMap<string, number>;
  readonly last: ReadonlySet<string>;
  /** Words around a number that add nothing ("number", "option"). */
  readonly numberNoise: ReadonlySet<string>;
}

/** Copy key to its text, or undefined. */
export type CopyLookup = (key: string) => string | undefined;

export function lexiconFrom(copy: CopyLookup): Lexicon {
  const parts = (key: string): string[] => (copy(key) ?? '').split('|').map((p) => p.trim()).filter((p) => p !== '');
  const phrases = (key: string): Phrases => parts(key).map(tokens).filter((p) => p.length > 0);
  const words = (key: string): Set<string> => new Set(phrases(key).flat());
  const digits = new Map<string, number>();
  parts('input.voice.word.digits').forEach((w, i) => digits.set(w, i));
  const ordinals = new Map<string, number>();
  for (let n = 1; n <= 5; n++) for (const w of phrases(`input.voice.ordinal.${n}`).flat()) ordinals.set(w, n);
  return {
    filler: words('input.voice.word.filler'),
    question: words('input.voice.word.question'),
    yes: phrases('input.voice.word.yes'),
    no: phrases('input.voice.word.no'),
    stop: words('input.voice.word.stop'),
    confirm: phrases('input.voice.word.confirm'),
    commands: { help: phrases('input.voice.cmd.help'), repeat: phrases('input.voice.cmd.repeat'), pause: phrases('input.voice.cmd.pause') },
    alias: { back: phrases('input.voice.alias.back'), more: phrases('input.voice.alias.more'), primary: phrases('input.voice.alias.primary') },
    digits,
    ordinals,
    last: words('input.voice.ordinal.last'),
    numberNoise: words('input.voice.word.number_noise'),
  };
}
