/**
 * Byte-for-byte snapshots in tests/regression/__snapshots__/. A snapshot changes ONLY when REGRESSION_UPDATE=1: no
 * `--update-snapshots`, no missing-file auto-write. A missing file fails and says how to create it, so a new case is a
 * visible, reviewed addition (CLAUDE.md §13.4: never update a snapshot just to go green; the diff is the evidence).
 */
import { expect } from '@playwright/test';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const DIR = fileURLToPath(new URL('../__snapshots__/', import.meta.url));
export const UPDATING = process.env['REGRESSION_UPDATE'] === '1';

/** Compare `actual` with the file `name`, exactly (LF line ends, one final newline), or write it when updating. */
export function matchSnapshot(name: string, actual: string): void {
  const file = DIR + name;
  const text = `${actual.replace(/\r\n/g, '\n').trimEnd()}\n`;
  if (UPDATING) {
    mkdirSync(DIR, { recursive: true });
    writeFileSync(file, text);
    return;
  }
  expect(existsSync(file), `snapshot ${name} does not exist: run once with REGRESSION_UPDATE=1 and review the new file`).toBe(true);
  expect(text, `snapshot ${name} (REGRESSION_UPDATE=1 rewrites it; read the diff first)`).toBe(readFileSync(file, 'utf8').replace(/\r\n/g, '\n'));
}
