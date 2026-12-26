// The owner report carries the four Site-mode owner obligations (T-350; privacy.md 10E: "These appear in the owner README section and the owner
// report"), and says the same four things, in the same order, as README.md's "Owners who install SHAPESHIFT". Pure: no browser, no build.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { makeTranslate } from '../src/report-copy';
import { renderReport } from '../src/report-html';
import type { ReportData } from '../src/report-model';
import { REPO } from './helpers';

const DATA: ReportData = {
  site: 'Hotel',
  audit: 'build-static',
  catalogVersion: '1.0.0',
  catalogHash: 'abcdef012345',
  screens: 1,
  passing: 1,
  classes: [],
  failures: [],
  signed: undefined,
  floor: undefined,
  regression: undefined,
  debt: undefined,
};

// One word each obligation cannot be said without; the same four, in order, in the README list and in the report.
const MARKS = ['ss-*', 'analytics', 'privacy notice', 'original pages'] as const;

const readmeItems = (): string[] => {
  const text = readFileSync(join(REPO, 'README.md'), 'utf8');
  const at = text.indexOf('## Owners who install SHAPESHIFT');
  return [...text.slice(at).matchAll(/^\d+\.\s+(.+)$/gm)].map((m) => m[1] ?? '').slice(0, MARKS.length);
};

describe('the owner report names the owner obligations', () => {
  const html = renderReport(DATA, makeTranslate());
  const section = html.slice(html.indexOf('What the site owner keeps doing'));
  const items = [...section.matchAll(/<li>(.*?)<\/li>/g)].map((m) => m[1] ?? '');

  it('has the section, with exactly the four obligations', () => {
    expect(html).toContain('<h2>What the site owner keeps doing</h2>');
    expect(items).toHaveLength(MARKS.length);
  });

  it.each(MARKS.map((mark, i) => [mark, i] as const))('obligation %s is the same one, in the same place, as in the README', (mark, i) => {
    expect(items[i]).toContain(mark);
    expect(readmeItems()[i]).toContain(mark);
  });

  it('never says the site or SHAPESHIFT is compliant', () => {
    expect(section.toLowerCase()).not.toMatch(/compliant|complies|conforms/);
  });
});
