/**
 * T-390 / WCAG 2.5.3 Label in Name, for one scope of a page: every button, field, summary and group is named by the text a
 * sighted visitor sees on it. The accessible name is computed by Playwright (accname, the same code in every engine).
 *   - a button's name is its text; a stepper's Decrease and Increase extend it with the field's label (aria-label), so there the
 *     name must CONTAIN the visible word and name the field
 *   - a field's name is its label; a group's name is its legend
 *   - a control with no visible label (the three date selects) still has some name
 */
import { expect } from '@playwright/test';
import type { Page } from '@playwright/test';

const escape = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

interface Control { readonly n: number; readonly kind: string; readonly visible: string; readonly extended: boolean }

/** Runs in the page: tags every control inside `scope` with data-n and says what it is called on the screen. */
const describeControls = (scope: string): Control[] => {
  const root = document.querySelector(scope);
  if (root === null) return [];
  const found = [...root.querySelectorAll<HTMLElement>('button, input:not([type="hidden"]), select, textarea, summary, fieldset')]
    .filter((el) => !el.closest('[hidden]') && el.getBoundingClientRect().width > 0);
  return found.map((el, n) => {
    el.setAttribute('data-n', String(n));
    const kind = el.tagName.toLowerCase();
    const extended = kind === 'button' && el.hasAttribute('aria-label');
    if (kind === 'button' || kind === 'summary') return { n, kind, visible: (el.textContent ?? '').trim(), extended };
    if (kind === 'fieldset') return { n, kind, visible: (el.querySelector('legend')?.textContent ?? '').trim(), extended };
    const labels = (el as HTMLInputElement).labels;
    return { n, kind, visible: [...(labels ?? [])].map((l) => (l.textContent ?? '').trim()).join(' '), extended };
  });
};

/** What is wrong with the names inside `scope`, as sentences; `[]` when every control is named by its visible text. */
export async function nameProblems(page: Page, scope: string): Promise<{ checked: number; problems: string[] }> {
  const controls = await page.evaluate(describeControls, scope);
  const problems: string[] = [];
  for (const { n, kind, visible, extended } of controls) {
    const el = page.locator(`${scope} [data-n="${n}"]`);
    const attempt = async (what: string, check: () => Promise<void>): Promise<void> => {
      await check().catch(() => problems.push(`${kind} "${visible}": ${what}`));
    };
    const quick = { timeout: 1_500 };
    if (visible === '') {
      if (kind !== 'fieldset') await attempt('has no name', () => expect(el).not.toHaveAccessibleName('', quick));
      continue;
    }
    await attempt(extended ? 'its name does not contain its visible text' : 'its name is not its visible text', () => expect(el).toHaveAccessibleName(extended ? new RegExp(escape(visible)) : visible, quick));
  }
  return { checked: controls.length, problems };
}
