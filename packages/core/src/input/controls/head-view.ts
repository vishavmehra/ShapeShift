// What the head-pointer control shows for each state (accessibility.md 8E: dwell only, every state is text). Pure.
// The keys are the `input.head.*` copy keys. The status keys mirror head/copy.ts STATUS_KEY; they are repeated here
// because this file is in the main bundle and head/ may not be (head/surface.test.ts), and a test keeps the two equal.
import type { HeadStatus } from '../head/types';
import type { ControlButton, ControlView, CopyRef } from './control-view';

/**
 * `idle` is off; `memory` is the low-memory warning, shown before anything is fetched (T-540); `fetching` is the chunk's own script
 * arriving; `consent` is the size and the question; `on` follows the pointer's own status.
 */
export type HeadPhase = 'idle' | 'memory' | 'fetching' | 'consent' | 'failed' | 'on';

export interface HeadUi {
  readonly phase: HeadPhase;
  readonly status: HeadStatus;
  /** The one-time download in whole megabytes, known once the chunk has loaded. */
  readonly sizeMb: number | undefined;
}

/** The part of the head pointer's code the element needs. `controls/head-controller.ts` implements it. */
export interface HeadPort {
  ui(): HeadUi;
  act(action: string): void;
}

export const HEAD_STATUS_KEY: Readonly<Record<HeadStatus, string | undefined>> = {
  off: undefined,
  loading: 'input.head.loading',
  calibrating: 'input.head.calibrate',
  tracking: 'input.head.ready',
  lost: 'input.head.lost',
  paused: 'input.head.paused',
  denied: 'input.head.denied',
  unavailable: 'input.head.unavailable',
};

const b = (action: string, label: string, busy = false): ControlButton => ({ action, label, ...(busy ? { busy } : {}) });
const OPEN = 'input.head.start';
const STOP = b('stop', 'input.head.stop');

function buttons(ui: HeadUi): readonly ControlButton[] {
  switch (ui.phase) {
    case 'memory':
      return [b('proceed', 'input.head.action.proceed'), b('cancel', 'input.head.action.cancel')];
    case 'fetching':
      return [b('open', OPEN, true)];
    case 'consent':
      return [b('begin', 'input.head.action.begin'), b('cancel', 'input.head.action.cancel')];
    case 'on':
      switch (ui.status) {
        case 'tracking':
        case 'lost':
          return [b('pause', 'input.head.pause'), b('recalibrate', 'input.head.recalibrate'), STOP];
        case 'paused':
          return [b('resume', 'input.head.resume'), STOP];
        case 'denied':
          return [b('begin', 'input.head.action.begin'), b('cancel', 'input.head.action.cancel')];
        default: // loading, calibrating, unavailable
          return [STOP];
      }
    default: // idle, failed
      return [b('open', OPEN)];
  }
}

export function headView(ui: HeadUi): ControlView {
  const idle = ui.phase === 'idle' || ui.phase === 'failed' || ui.phase === 'fetching';
  const lines: CopyRef[] = [];
  if (idle || ui.phase === 'consent' || ui.phase === 'memory') lines.push({ key: 'input.head.prompt' });
  if (ui.phase === 'consent' && ui.sizeMb !== undefined) lines.push({ key: 'input.head.download', values: { size: ui.sizeMb } });
  const key = ui.phase === 'fetching' ? 'input.head.loading' : ui.phase === 'failed' ? 'input.head.unavailable' : ui.phase === 'memory' ? 'input.head.memory' : ui.phase === 'on' ? HEAD_STATUS_KEY[ui.status] : undefined;
  return { lines, status: key === undefined ? undefined : { key }, progress: undefined, buttons: buttons(ui) };
}
