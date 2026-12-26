/**
 * The state map is true (tests/support/states.ts; T-391, T-414): every state in design-doc §18 has a real test in states.spec.ts (a title that starts
 * with the state's name, not a `test.fixme`), every `test.fixme` there carries a `waiting-on` reason and belongs to a state the map lists as open, and no
 * test in that file belongs to a state the doc does not have. No browser: it reads the files. The open states are written into the report, not hidden.
 */
import { existsSync, readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { STATES } from '../support/states';

const root = new URL('../../', import.meta.url);
const path = (file: string): string => decodeURIComponent(new URL(file, root).pathname).replace(/^\/([A-Za-z]:)/, '$1');
const source = readFileSync(path('tests/e2e/states.spec.ts'), 'utf8').replace(/\r/g, '');

/** The titles of the tests that run (test( and test.describe-less loops are written `test(\`...\``), and of the test.fixme placeholders. */
const titles = (kind: 'test' | 'test.fixme'): string[] =>
  [...source.matchAll(new RegExp(`^\\s*${kind.replace('.', '\\.')}\\((['\`])(.+?)\\1`, 'gm'))].map((m) => m[2] as string);

test('every state in design-doc §18 has a real test in states.spec.ts', () => {
  const running = titles('test');
  const missing = STATES.filter((s) => !running.some((t) => t.startsWith(`${s.prefix}:`) || t.startsWith(`${s.prefix} (`))).map((s) => s.name);
  expect(missing, 'states with no running test').toEqual([]);
});

test('a test.fixme in states.spec.ts has a waiting-on reason and belongs to a state the map lists as open', () => {
  const fixmes = titles('test.fixme');
  const open = STATES.filter((s) => s.open !== undefined);
  expect(fixmes.length, 'a placeholder for each open state (none when the map lists none)').toBeGreaterThanOrEqual(open.length);
  for (const title of fixmes) expect(open.some((s) => title.startsWith(s.prefix)), `"${title}" is a state the map calls open`).toBe(true);
  expect((source.match(/type: 'waiting-on'/g) ?? []).length, 'waiting-on reasons').toBeGreaterThanOrEqual(fixmes.length);
  for (const s of open) expect((s.open ?? '').length, `${s.name} says what is open`).toBeGreaterThan(20);
  test.info().annotations.push({ type: 'open-states', description: open.map((s) => s.name).join(', ') });
});

test('no test in states.spec.ts belongs to a state design-doc §18 does not have', () => {
  const known = (t: string): boolean => STATES.some((s) => t.startsWith(s.prefix));
  expect([...titles('test'), ...titles('test.fixme')].filter((t) => !known(t)), 'titles that name no state').toEqual([]);
});

test('docs: the §18 table lists the same thirteen states', () => {
  const doc = path('docs/design-doc.md');
  test.skip(!existsSync(doc), 'docs/ is not part of the repository on GitHub: this check runs where the docs are');
  const text = readFileSync(doc, 'utf8').replace(/\r/g, '');
  const section = /# 18\. Complete-product states[\s\S]*?(?=\n# 19\.)/.exec(text)?.[0] ?? '';
  const named = [...section.matchAll(/^\| ([A-Z][A-Za-z ]+) \| /gm)].map((m) => m[1] as string).filter((n) => n !== 'State');
  expect([...named].sort(), 'states in the doc').toEqual(STATES.map((s) => s.name).sort());
});
