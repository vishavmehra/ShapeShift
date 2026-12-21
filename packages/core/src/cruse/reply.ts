// The words a pick is sent back in (D-149). A peer's choice is answered with a new turn to the same
// peer, worded as the runtime's own widget words it: a prefix, then the option's own title (else its
// value). The prefix and the separator come from the copy table (`peer.choose.reply`,
// `peer.join.field`), so this holds no visible string. PURE.
import type { PeerOption } from './types';

/** Hidden and format characters never go into a turn: a peer's words reach a model here. */
const HIDDEN = /[\p{Cc}\p{Cf}]/gu;

const clean = (s: string): string => s.replace(HIDDEN, '');

/** The peer's own words for an option: its title, else its value. */
export const choiceWords = (o: PeerOption): string => clean(o.title.trim() !== '' ? o.title : o.value);

/** What the runtime's own widget sends as `interaction.value`: the option's value, else its title. */
export const choiceValue = (o: PeerOption): string => clean(o.value.trim() !== '' ? o.value : o.title);

export function choiceReply(o: PeerOption, copy: { readonly prefix: string; readonly sep: string }): string {
  return `${copy.prefix}${copy.sep}${choiceWords(o)}`;
}
