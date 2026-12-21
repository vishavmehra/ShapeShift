/**
 * Splits peer or answer text into paragraphs at blank lines (any run of two or more line
 * breaks). Pure, so it is unit-tested without a browser.
 *
 * Nothing is lost: only line breaks around a split and surrounding spaces are removed, and a
 * single line break inside a paragraph is kept as a space. The text is later set through
 * textContent, never parsed as markup (docs/api-contracts.md §10H: peer strings are text).
 */
export function splitParagraphs(text: string): string[] {
  return text
    .split(/(?:\r\n|\r|\n){2,}/)
    .map((part) => part.replace(/\s*(?:\r\n|\r|\n)\s*/g, ' ').trim())
    .filter((part) => part !== '');
}
