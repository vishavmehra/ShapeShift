// Deterministic file output: fixed key order (the callers build objects in schema order), two-space
// indent, one trailing newline, "\n" line ends. Same value, same bytes.
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

export const jsonText = (value: unknown): string => `${JSON.stringify(value, null, 2)}\n`;

export function writeJson(path: string, value: unknown): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, jsonText(value));
}

/** A text file (the report's HTML and CSS), written the same way: same text, same bytes. */
export function writeText(path: string, text: string): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
}
