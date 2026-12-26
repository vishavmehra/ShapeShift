// BROWSER ONLY. Puts a reused audit frame back to the state it had when it finished loading (NEW-12, dom-sandbox.ts).
// Nothing of the last screen may survive in it, because a review screen holds the visitor's own values (R6).

/** Identifier for the frame's `<title>` (axe `document-title`); never shown, the frame is hidden. */
export const FRAME_TITLE = 'ss-audit';

/** What a frame holds once its stylesheets, engine and axe are loaded: the head nodes and the `<html>` attributes. */
export interface Clean {
  readonly head: ReadonlySet<Node>;
  readonly html: Readonly<Record<string, string>>;
}

export function cleanOf(doc: Document): Clean {
  return { head: new Set(doc.head.childNodes), html: Object.fromEntries(Array.from(doc.documentElement.attributes, (a) => [a.name, a.value])) };
}

/**
 * Wipe a used frame back to `clean`: the body is emptied (text, form values and whatever else the screen drew go with it),
 * body attributes go, head nodes added since are removed, `<html>` attributes and the title are restored. Stylesheets, the
 * engine and axe stay: warming paid for them. Proven in test/audit/reuse.pw.ts.
 */
export function wipe(doc: Document, clean: Clean): void {
  doc.body.replaceChildren();
  for (const name of doc.body.getAttributeNames()) doc.body.removeAttribute(name);
  for (const node of Array.from(doc.head.childNodes)) if (!clean.head.has(node)) node.remove();
  for (const name of doc.documentElement.getAttributeNames()) if (!(name in clean.html)) doc.documentElement.removeAttribute(name);
  for (const [k, v] of Object.entries(clean.html)) doc.documentElement.setAttribute(k, v);
  doc.title = FRAME_TITLE;
}
