import { describe, expect, it } from 'vitest';
import { AXE_TAGS, summariseAxe } from '../../src/audit/axe-runner';
import { axePasses, checksPass } from '../../src/audit/checks';

const pass = [{}];
describe('summariseAxe', () => {
  it('counts violations and incomplete separately and lists rule ids', () => {
    const s = summariseAxe({
      violations: [{ id: 'button-name' }],
      incomplete: [{ id: 'color-contrast' }, { id: 'aria-valid-attr-value' }],
      passes: pass,
      testEngine: { version: '4.14.1' },
    });
    expect(s.check).toEqual({ violations: 1, incomplete: 2, rulesVersion: '4.14.1' });
    expect(s.rules).toEqual(['button-name', 'color-contrast', 'aria-valid-attr-value']);
  });

  it('axe "incomplete" is a failure, not a maybe', () => {
    const s = summariseAxe({ violations: [], incomplete: [{ id: 'color-contrast' }], passes: pass });
    expect(axePasses(s.check)).toBe(false);
  });

  it('a run that decided nothing (empty or hidden frame) is a failure, not a pass', () => {
    const s = summariseAxe({ violations: [], incomplete: [], passes: [] });
    expect(s.check.incomplete).toBe(1);
    expect(axePasses(s.check)).toBe(false);
  });

  it('a clean run passes', () => {
    const s = summariseAxe({ violations: [], incomplete: [], passes: pass, testEngine: { version: '4.14.1' } });
    expect(checksPass({ axe: s.check, analytic: 'pass' })).toBe(true);
    expect(checksPass({ axe: s.check, analytic: 'fail' })).toBe(false);
  });

  it('runs the WCAG 2.2 AA tag set', () => {
    expect(AXE_TAGS).toEqual(expect.arrayContaining(['wcag2aa', 'wcag21aa', 'wcag22aa']));
  });
});
