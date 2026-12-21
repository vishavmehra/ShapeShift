import { describe, expect, it } from 'vitest';
import { createActivity } from '../../src/ports/activity';

describe('activity: direct calls in flight', () => {
  it('is active between enter and leave, and counts overlapping calls', () => {
    const a = createActivity();
    expect(a.active()).toBe(false);
    const one = a.enter();
    const two = a.enter();
    one();
    expect(a.active()).toBe(true);
    two();
    expect(a.active()).toBe(false);
  });

  it('leaving twice does not let a later call look idle while another is still running', () => {
    const a = createActivity();
    const one = a.enter();
    const two = a.enter();
    one();
    one();
    expect(a.active()).toBe(true);
    two();
    expect(a.active()).toBe(false);
  });
});
