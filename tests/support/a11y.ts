/**
 * axe helper for the e2e suite (docs/testing.md §6.2: "run axe after every new screen").
 * axe-core is injected from node_modules, never from a CDN (CLAUDE.md §6.6). Rules: WCAG 2.2 A and
 * AA tags only. The result must be clean: any violation AND any "incomplete" (needs review) fails,
 * because an unreviewed item is not evidence of a pass. Automated checks cover only part of WCAG;
 * a pass here is never a compliance claim (R7).
 *
 * Forced colors: axe cannot read the colours the browser substitutes (it reports fg and bg as the
 * same colour, "incomplete"). So when `(forced-colors: active)` matches, axe `color-contrast` is
 * turned off and replaced by forcedColorsContrastFindings (below). Every other mode keeps it.
 *
 * Runtime UI: the reference runtime mounts its own chat UI in #agent-app and we cannot edit it
 * (R1). Findings inside it are tagged "[runtime UI]", printed and added to the test annotations,
 * but not asserted: they must stay visible without failing the site's own assertions.
 */
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';

export const AXE_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'] as const;
/** WCAG 1.4.3 (AA), normal-size text. Used for all text, so the check is stricter than WCAG for large text. */
export const MIN_CONTRAST = 4.5;
const MAX_NODES_SHOWN = 3;
/** Where the runtime mounts its UI (boot("#agent-app", ...) in each site's js/assistant.js). */
export const RUNTIME_UI_ROOT = '#agent-app';
export const RUNTIME_UI_TAG = '[runtime UI] ';

interface AxeNode {
  target: unknown[];
}
interface AxeItem {
  id: string;
  impact?: string | null;
  help: string;
  nodes: AxeNode[];
}
interface AxeResults {
  violations: AxeItem[];
  incomplete: AxeItem[];
}
interface ContrastResult {
  checked: number;
  findings: string[];
}

let axeSource: string | undefined;
function loadAxe(): string {
  axeSource ??= readFileSync(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8');
  return axeSource;
}

function describeItem(kind: 'violation' | 'incomplete', item: AxeItem): string {
  const shown = item.nodes
    .slice(0, MAX_NODES_SHOWN)
    .map((n) => n.target.flat().join(' '))
    .join(' ; ');
  const more = item.nodes.length > MAX_NODES_SHOWN ? ` (+${item.nodes.length - MAX_NODES_SHOWN} more)` : '';
  return `${kind} ${item.id} [${item.impact ?? 'n/a'}] x${item.nodes.length} | ${shown}${more} | fix: ${item.help}`;
}

/** One axe run over `scope` (undefined = whole page): one line per finding. `skipContrast` turns off axe color-contrast. */
async function axeRun(page: Page, skipContrast: boolean, scope?: object): Promise<string[]> {
  const results = await page.evaluate(
    ({ tags, skip, context }) =>
      (
        globalThis as unknown as {
          axe: { run(ctx: unknown, opts: object): Promise<AxeResults> };
        }
      ).axe.run(context ?? document, {
        runOnly: { type: 'tag', values: tags },
        resultTypes: ['violations', 'incomplete'],
        ...(skip ? { rules: { 'color-contrast': { enabled: false } } } : {}),
      }),
    { tags: [...AXE_TAGS], skip: skipContrast, context: scope ?? null },
  );
  return [
    ...results.violations.map((v) => describeItem('violation', v)),
    ...results.incomplete.map((i) => describeItem('incomplete', i)),
  ];
}

/** Site findings first, then runtime-UI findings (tagged). axe is run twice when #agent-app exists. */
async function runAxe(page: Page, skipContrast: boolean): Promise<string[]> {
  // evaluate(string) goes through CDP, so a page Content-Security-Policy cannot block the injection.
  await page.evaluate(loadAxe());
  const hasRuntimeUi = await page.evaluate((root) => document.querySelector(root) !== null, RUNTIME_UI_ROOT);
  if (!hasRuntimeUi) return axeRun(page, skipContrast);
  const site = await axeRun(page, skipContrast, { exclude: [RUNTIME_UI_ROOT] });
  const runtime = await axeRun(page, skipContrast, { include: [RUNTIME_UI_ROOT] });
  return [...site, ...runtime.map((f) => RUNTIME_UI_TAG + f)];
}

/** axe findings on the current page (empty = clean). Uses the forced-colors replacement when active. */
export async function axeFindings(page: Page): Promise<string[]> {
  return runAxe(page, await forcedColorsActive(page));
}

export function forcedColorsActive(page: Page): Promise<boolean> {
  return page.evaluate(() => matchMedia('(forced-colors: active)').matches);
}

/**
 * Replacement for axe color-contrast under forced colors. Checks every visible element that is a
 * text-bearing control (button, a[href], input with text, select, textarea, summary) or directly
 * contains non-whitespace text (h1-h6, p, li, label, legend, dt, dd, td, th, caption, span, strong,
 * em, small, div): computed `color` against the effective background (own and ancestor backgrounds
 * composited until an opaque one, else the system Canvas colour). Fails below MIN_CONTRAST, and
 * fails closed on a background-image or an unreadable colour, because neither can be measured.
 * Not covered: text inside images or SVG, and ::before/::after generated text.
 */
export async function forcedColorsContrastFindings(page: Page): Promise<ContrastResult> {
  return page.evaluate(({ min, root, tag }) => {
    type Rgba = [number, number, number, number];
    const parse = (css: string): Rgba | null => {
      const m = css.match(/-?[\d.]+%?/g);
      if (!m || !/^(rgba?|color\(srgb)/.test(css)) return null;
      const srgb = css.startsWith('color(');
      const n = m.map((v, i) => (v.endsWith('%') ? parseFloat(v) / 100 : parseFloat(v) * (srgb && i < 3 ? 255 : 1)));
      const a = m[3] === undefined ? 1 : n[3] ?? 1;
      return [n[0] ?? 0, n[1] ?? 0, n[2] ?? 0, a];
    };
    const over = (top: Rgba, bottom: Rgba): Rgba => [
      top[0] * top[3] + bottom[0] * (1 - top[3]),
      top[1] * top[3] + bottom[1] * (1 - top[3]),
      top[2] * top[3] + bottom[2] * (1 - top[3]),
      1,
    ];
    const lum = ([r, g, b]: Rgba): number => {
      const f = (c: number) => ((c /= 255) <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
      return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
    };
    const canvas = (): Rgba => {
      const probe = document.createElement('div');
      probe.style.backgroundColor = 'Canvas';
      document.body.append(probe);
      const c = parse(getComputedStyle(probe).backgroundColor);
      probe.remove();
      return c ?? [255, 255, 255, 1];
    };
    const NO_TEXT = ['hidden', 'checkbox', 'radio', 'range', 'color', 'file', 'image'];
    const CONTROLS = 'button, a[href], input, select, textarea, summary';
    const TEXTS = 'h1, h2, h3, h4, h5, h6, p, li, label, legend, dt, dd, td, th, caption, span, strong, em, small, div';
    const ownText = (el: Element) =>
      [...el.childNodes].some((n) => n.nodeType === Node.TEXT_NODE && (n.textContent ?? '').trim() !== '');
    const controls = [...document.querySelectorAll(`${CONTROLS}, ${TEXTS}`)].filter((el) => {
      if (getComputedStyle(el).visibility !== 'visible' || el.getClientRects().length === 0) return false;
      if (el instanceof HTMLInputElement) return !NO_TEXT.includes(el.type);
      if (el instanceof HTMLSelectElement || el instanceof HTMLTextAreaElement) return true;
      return ownText(el) || (el.matches(CONTROLS) && (el.textContent ?? '').trim() !== '');
    });
    const findings: string[] = [];
    for (const el of controls) {
      const mark = el.closest(root) ? tag : '';
      const name = ((el as HTMLInputElement).value || el.textContent || el.getAttribute('aria-label') || '').trim().slice(0, 40);
      const who = `${el.tagName.toLowerCase()}${el.id ? `#${el.id}` : ''} "${name}"`;
      const layers: Rgba[] = [];
      let measurable = true;
      let opaque = false;
      for (let e: Element | null = el; e && !opaque; e = e.parentElement) {
        const style = getComputedStyle(e);
        const bg = parse(style.backgroundColor);
        if (style.backgroundImage !== 'none' || !bg) {
          findings.push(`${mark}forced-colors contrast | ${who} | cannot measure: ${bg ? 'background-image' : 'unreadable background colour'} on <${e.tagName.toLowerCase()}>`);
          measurable = false;
          break;
        }
        layers.push(bg);
        opaque = bg[3] === 1;
      }
      const fg = parse(getComputedStyle(el).color);
      if (!measurable) continue;
      if (!fg) {
        findings.push(`${mark}forced-colors contrast | ${who} | cannot measure: unreadable text colour`);
        continue;
      }
      const base = layers.reduceRight<Rgba>((under, layer) => over(layer, under), opaque ? [0, 0, 0, 1] : canvas());
      const text = over(fg, base);
      const [hi, lo] = [lum(text), lum(base)].sort((x, y) => y - x) as [number, number];
      const ratio = (hi + 0.05) / (lo + 0.05);
      if (ratio < min) {
        findings.push(`${mark}forced-colors contrast | ${who} | ratio ${ratio.toFixed(2)}:1 < ${min}:1 (text rgb(${text.slice(0, 3).map(Math.round)}) on rgb(${base.slice(0, 3).map(Math.round)}))`);
      }
    }
    return { checked: controls.length, findings };
  }, { min: MIN_CONTRAST, root: RUNTIME_UI_ROOT, tag: RUNTIME_UI_TAG });
}

/**
 * Fail unless axe finds nothing inside `selector`, runtime UI included and untagged. For the parts of the
 * runtime's UI whose CSS we own (sites/*\/css, scoped under #agent-app), so a finding there is ours to fix.
 */
export async function expectAxeCleanWithin(page: Page, selector: string, label: string): Promise<void> {
  await page.evaluate(loadAxe());
  const findings = await axeRun(page, await forcedColorsActive(page), { include: [selector] });
  expect(findings, `axe findings inside ${selector} on ${label} (${page.url()})`).toEqual([]);
}

/**
 * Fail unless axe reports 0 violations and 0 incomplete on the site's own markup. `label` names the
 * screen and mode. Runtime-UI findings never fail this call; they are printed and annotated.
 */
export async function expectAxeClean(page: Page, label: string): Promise<void> {
  const forced = await forcedColorsActive(page);
  const findings = await runAxe(page, forced);
  let note = '';
  if (forced) {
    const contrast = await forcedColorsContrastFindings(page);
    findings.push(...contrast.findings);
    note = ` (forced colors: contrast checked on ${contrast.checked} elements, not by axe)`;
  }
  const runtime = findings.filter((f) => f.startsWith(RUNTIME_UI_TAG));
  const site = findings.filter((f) => !f.startsWith(RUNTIME_UI_TAG));
  const verdict = site.length === 0 ? '0 violations, 0 incomplete' : `${site.length} finding(s)`;
  console.log(`[axe] ${label}: ${verdict}${note}${runtime.length ? `; ${runtime.length} runtime UI finding(s) reported, not asserted` : ''}`);
  for (const f of runtime) {
    console.log(`[axe][runtime UI] ${label}: ${f.slice(RUNTIME_UI_TAG.length)}`);
    test.info().annotations.push({ type: 'runtime-ui-axe', description: `${label}: ${f.slice(RUNTIME_UI_TAG.length)}` });
  }
  expect(site, `axe findings on ${label} (${page.url()})`).toEqual([]);
}
