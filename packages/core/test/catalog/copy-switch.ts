/**
 * Test support: switch the catalog copy table inside the page (D-54: one locale for every word
 * and month name). The shared fixture bundle does not expose setCatalogCopy, and a second copy
 * of catalog-copy.ts would be a different module instance, so this builds a small bundle of its
 * own (the whole catalog plus the setter) and injects it BEFORE the fixture script. Its
 * component classes then win customElements.define and share its own copy table.
 *
 * Call installCopySwitch(page, testInfo) before openFixture(), then setCopy(page, table).
 */
import type { Page, TestInfo } from '@playwright/test';
import { build } from 'esbuild';

declare global {
  interface Window {
    ssSetCopy(table: object): void;
  }
}

const ENTRY = `
import { setCatalogCopy } from './src/catalog/catalog-copy';
import { registerCatalog } from './src/catalog/register';
import { DATE_DEFAULT_WINDOW_DAYS } from './src/config/thresholds';
registerCatalog({ announceMinGapMs: 250, dateDefaultWindowDays: DATE_DEFAULT_WINDOW_DAYS });
window.ssSetCopy = setCatalogCopy;
`;

let bundle: Promise<string> | null = null;

async function buildBundle(testInfo: TestInfo): Promise<string> {
  const coreDir = testInfo.project.testDir.replaceAll('\\', '/').replace(/\/test\/catalog$/, '');
  const result = await build({
    stdin: { contents: ENTRY, resolveDir: coreDir, loader: 'ts' },
    bundle: true,
    format: 'iife',
    target: 'es2022',
    write: false,
    logLevel: 'warning',
  });
  const file = result.outputFiles[0];
  if (file === undefined) throw new Error('copy-switch bundle produced no output');
  return file.text;
}

export async function installCopySwitch(page: Page, testInfo: TestInfo): Promise<void> {
  bundle ??= buildBundle(testInfo);
  await page.addInitScript({ content: await bundle });
}

export function setCopy(page: Page, table: object): Promise<void> {
  return page.evaluate((next) => window.ssSetCopy(next), table);
}

/** A second language for the tests: the words and the month names must switch together. */
export const HI_COPY = {
  meta: { locale: 'hi-IN', version: 1 },
  'field.optional': { text: '(वैकल्पिक)' },
  'field.error.prefix': { text: 'त्रुटि:' },
  'field.date.day': { text: 'दिन' },
  'field.date.month': { text: 'महीना' },
  'field.date.year': { text: 'वर्ष' },
  'field.stepper.decrease': { text: 'घटाएँ' },
  'field.stepper.increase': { text: 'बढ़ाएँ' },
  'field.stepper.decrease.label': { text: 'घटाएँ ⟦P1⟧', params: ['label'] },
  'field.stepper.increase.label': { text: 'बढ़ाएँ ⟦P1⟧', params: ['label'] },
  'field.stepper.atMin': { text: 'यह सबसे कम मान है।' },
  'field.stepper.atMax': { text: 'यह सबसे अधिक मान है।' },
} as const;
