// Shared by the voice tests: the real English lexicon from the core copy table, and the screens a
// hotel booking shows, as the shell would list them for the matcher.
import core from '../../../src/copy/en.json';
import { lexiconFrom, type Lexicon } from '../../../src/input/voice/lexicon';
import type { Candidate, Commit } from '../../../src/input/voice/types';

const table = core as unknown as Record<string, { text?: string } | undefined>;
export const LEX: Lexicon = lexiconFrom((key) => table[key]?.text);

export const choose = (n: number, label: string, commit?: Commit): Candidate => ({
  label,
  intent: { kind: 'choose', n },
  ...(commit === undefined ? {} : { commit }),
});
export const button = (kind: 'activate' | 'back' | 'more', label: string, commit?: Commit): Candidate => ({
  label,
  intent: { kind },
  ...(commit === undefined ? {} : { commit }),
});

/** Room cards: choosing one leads to the hold, which the runtime confirms (a write). */
export const ROOMS: readonly Candidate[] = [
  choose(1, 'Choose Garden room', 'write'),
  choose(2, 'Choose Sea view room', 'write'),
  choose(3, 'Choose Courtyard room', 'write'),
  button('back', 'Back'),
];
/** The review: the one primary button is the irreversible booking. */
export const REVIEW: readonly Candidate[] = [button('activate', 'Book this room', 'irreversible'), button('back', 'Back')];
export const DETAILS: readonly Candidate[] = [button('activate', 'Save and go on'), button('back', 'Back')];

export const DIALOG = { accept: 'Yes, go ahead', decline: 'No, go back' } as const;
