// R6: a LayoutWhy is shown on this device and goes nowhere else. `obs/` writes spans and `ports/`
// talks to the runtime and the network side, so neither may even mention the report or its
// builder: a mention is the first step to serialising it into a span, a prompt or storage.
import { readFileSync, readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// The core tsconfig has no @types/node; test/*/node-fs*.d.ts declare the two calls used here.
const SRC = new URL('../../src/', import.meta.url);
const MENTION = /layout\/why|types\/why|\bLayoutWhy\b|\bbuildLayoutWhy\b|\bWhyRejection\b|\bPointerBand\b/;

function tsFiles(dir: URL): URL[] {
  return readdirSync(dir).flatMap((name) => {
    if (name.endsWith('.ts')) return [new URL(name, dir)];
    try {
      return tsFiles(new URL(`${name}/`, dir)); // a folder
    } catch {
      return []; // a file that is not source
    }
  });
}
const mentions = (dir: URL): string[] =>
  tsFiles(dir).filter((f) => MENTION.test(readFileSync(f, 'utf8'))).map((f) => f.href);
const dirOf = (name: string): URL => new URL(`${name}/`, SRC);

describe('LayoutWhy stays on the device (R6)', () => {
  it.each(['obs', 'ports'])('src/%s never mentions the report or its builder', (name) => {
    expect(tsFiles(dirOf(name)).length).toBeGreaterThan(0); // the guard is looking at real files
    expect(mentions(dirOf(name))).toEqual([]);
  });

  it('the matcher is live: it flags each way of reaching the report', () => {
    for (const line of [
      "import { buildLayoutWhy } from '../layout/why';",
      "import type { LayoutWhy } from '../types';",
      "import type { WhyRejection } from '../types/why';",
    ]) expect(MENTION.test(line)).toBe(true);
    // ...and the folder scan finds a real mention where one exists.
    expect(mentions(dirOf('layout')).some((h) => h.endsWith('/why.ts'))).toBe(true);
    expect(MENTION.test("import type { WhyReport } from '../types';")).toBe(false); // the audit-side report is a different type
  });
});
