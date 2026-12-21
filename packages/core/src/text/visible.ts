// Control and format characters (bidi overrides, zero-width joiners, tag characters, bells) are
// shown by code, so nothing a peer or a data field sends is invisible to the visitor (D-78). Line
// breaks and tabs stay. PURE. For text that is shown as written (a bound `$data` string, a dialog
// quote); a name that stands in a sentence goes through `sanitiseName` instead.
export const visible = (text: string): string =>
  text.replace(/(?![\n\t])[\p{Cc}\p{Cf}]/gu, (c) => `[U+${(c.codePointAt(0) ?? 0).toString(16).toUpperCase().padStart(4, '0')}]`);
