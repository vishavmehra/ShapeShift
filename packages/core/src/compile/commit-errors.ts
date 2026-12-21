// BROWSER ONLY. After a failed submit (flow.md §14, "Error on submit"): the words go on the fields that
// have them (`error`, already-resolved text, WCAG 3.3.1) and the screen's `ss-error-summary` lists them
// with links. The summary takes focus on its heading when it gets its entries. Called by the committer
// only, so commit stays the one place focus moves (bugs.md AB-01). R4: attributes and a property, no markup.

/** One field's message: `field` is the flow's field name, `text` is resolved copy. */
export interface FieldErrorView {
  readonly field: string;
  readonly text: string;
}

/** True when the summary got at least one entry, which moves focus to its heading. */
export function showFieldErrors(root: ParentNode, errors: readonly FieldErrorView[]): boolean {
  const items: { text: string; field: string }[] = [];
  for (const { field, text } of errors) {
    const el = root.querySelector<HTMLElement>(`[data-ss-field="${field}"]`);
    if (el === null) continue;
    el.setAttribute('error', text);
    // The summary links to the field's id, or to its native control's id (`controlId`).
    items.push({ text, field: (el as { controlId?: string }).controlId ?? el.id });
  }
  const summary = root.querySelector('ss-error-summary');
  if (summary === null || items.length === 0) return false;
  Reflect.set(summary, 'items', items);
  return true;
}
