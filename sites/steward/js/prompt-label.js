// T-645: the front agent's prompt label ("concierge v3") for the `ss.turn` span. The file is generated beside the pages by
// tools/sites-build.mjs and read same-origin. Anything wrong with it (missing, not OK, bad JSON, a label that does not match
// the pattern) means no label: the label is a note on a span, so it never blocks a start or a turn.
const LABEL = /^[a-z][a-z0-9-]* v\d+$/;

/**
 * @param read  (href) => Promise<object>, the page's own same-origin JSON reader
 * @param href  where prompt-versions.json is
 * @returns the front agent's label, or undefined
 */
export async function frontPrompt(read, href) {
  try {
    const { front } = await read(href);
    return typeof front === "string" && LABEL.test(front) ? front : undefined;
  } catch {
    return undefined;
  }
}
