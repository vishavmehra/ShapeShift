/**
 * What a measuring spec (zoom.spec.ts, dom-order.spec.ts) checks about its own walk: every screen the driver went through
 * was measured, and the dialogs too. The count comes from the walk, not from a number copied from the flow, so a flow that
 * merges or splits a step (the hotel's "Your stay" once held three screens) cannot make the spec measure nothing and pass.
 */
import { expect } from '@playwright/test';

/** The least a booking can show: the stay, the room, the review and the result (lean asks for the name and email on the room's own screen). */
const LEAST_SCREENS = 4;

/** `walked` is what gate.ts `driveTo` returned (screen titles and "dialog: ..." entries); `measured` is what the spec's watcher read. */
export function expectWalkMeasured(walked: readonly string[], measured: readonly { where: string }[]): void {
  const titles = walked.filter((entry) => !entry.startsWith('dialog: '));
  const screens = measured.filter((m) => m.where.startsWith('screen: ')).map((m) => m.where.slice('screen: '.length));
  expect(titles.length, 'the walk went through the whole booking').toBeGreaterThanOrEqual(LEAST_SCREENS - 1); // driveTo stops at the review: the result is read below
  expect(titles.filter((t) => !screens.includes(t)), 'screens the walk went through that were not measured').toEqual([]);
  expect(screens.length, 'screens measured, the result included').toBeGreaterThanOrEqual(LEAST_SCREENS);
  expect(measured.filter((m) => m.where.startsWith('dialog: ')), 'both dialogs measured').toHaveLength(2);
}
