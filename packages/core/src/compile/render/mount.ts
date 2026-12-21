// BROWSER ONLY (takes a Document, so it also works in the audit frame's document). Turns a render
// Tree into DOM and checks the two things the shell promises: one h1 and one live region.
import type { SsError } from '../../types';
import { mount } from './tree';
import type { Tree } from './tree';
import { faultError } from './values';

export interface MountedScreen {
  /** The screen wrapper `div`, not yet attached to the page. */
  readonly root: HTMLElement;
  readonly heading: HTMLElement;
  /** The single `ss-status`. */
  readonly status: HTMLElement;
}

export function mountScreen(doc: Document, tree: Tree): { ok: true; value: MountedScreen } | { ok: false; errors: readonly SsError[] } {
  const bad = (detail: string) => ({ ok: false as const, errors: [faultError(detail)] });
  let root: HTMLElement;
  try {
    root = mount(doc, tree);
  } catch (e) {
    return bad(e instanceof Error ? e.message : 'mount failed'); // names a tag, never a value
  }
  // The headings draw their h1 when connected, so look at the tree's own markers, not the h1 element.
  const headings = root.querySelectorAll('ss-heading[level="1"], ss-review[heading]');
  const statuses = root.querySelectorAll('ss-status');
  const heading = headings[0];
  const status = statuses[0];
  if (headings.length !== 1 || heading === undefined) return bad('a screen has one h1');
  if (statuses.length !== 1 || status === undefined) return bad('a screen has one ss-status region');
  return { ok: true, value: { root, heading: heading as HTMLElement, status: status as HTMLElement } };
}
