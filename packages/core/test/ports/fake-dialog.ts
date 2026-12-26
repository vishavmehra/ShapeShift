// A stand-in for <ss-dialog-presenter> (public API: present, dismiss) and a real copy resolver over
// the real core copy table plus a few site keys, as a page would build it.
import en from '../../src/copy/en.json';
import type { DialogDecision, DialogRequest } from '../../src/catalog/ss-dialog-presenter';
import type { DialogHost } from '../../src/ports/dialog-host';
import { createCopyText, type CopyText } from '../../src/ports/dialog-presenters';
import { buildCopyTable } from '../../src/text/tables';
import type { CopyTableFile } from '../../src/types/copy';
import type { Glossary } from '../../src/types/copy';

/** The element the shell sets mode tokens on: attributes and custom properties land in maps. */
export class FakeElement {
  readonly attrs = new Map<string, string>();
  readonly styles = new Map<string, string>();
  setAttribute = (n: string, v: string): void => void this.attrs.set(n, v);
  removeAttribute = (n: string): void => void this.attrs.delete(n);
  readonly style = { setProperty: (n: string, v: string): void => void this.styles.set(n, v) };
}

export class FakeHost implements DialogHost {
  readonly element = new FakeElement();
  readonly requests: DialogRequest[] = [];
  dismissed = 0;
  /** What the visitor answers next; a function lets a test answer per dialog. */
  answer: DialogDecision | ((request: DialogRequest) => DialogDecision) = 'accept';
  /** Set to make present() reject, as the element does when busy or disconnected. */
  failure: Error | null = null;

  present(request: DialogRequest): Promise<DialogDecision> {
    this.requests.push(request);
    if (this.failure) return Promise.reject(this.failure);
    return Promise.resolve(typeof this.answer === 'function' ? this.answer(request) : this.answer);
  }

  dismiss(): void {
    this.dismissed += 1;
  }
}

const site = {
  'confirm.book_room.heading': { text: 'Book this room?', noModel: true },
  'confirm.book_room.accept': { text: 'Yes, book it', noModel: true },
  'confirm.book_room.decline': { text: 'No, go back', noModel: true },
  'review.room': { text: 'Room', noModel: true },
  'review.total': { text: 'Total', noModel: true },
};

const glossary: Glossary = { version: 1, names: {}, locked: {} };

/** Core keys merged with the site's, resolved for en-IN. */
export function testCopy(): CopyText {
  const built = buildCopyTable({ ...en, ...site } as unknown as CopyTableFile);
  if (!built.ok) throw new Error(`test copy table invalid: ${built.errors.map((e) => e.detail).join('; ')}`);
  return createCopyText(built.table, glossary, 'en-IN');
}

export const reviewTable = (): Record<string, string> => ({
  'review.room': 'Garden room',
  'review.total': '₹5,400',
});
