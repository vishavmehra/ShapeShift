// The copy keys the head pointer asks the shell to show. Keys only (R4, R12): the sentences live in
// copy/<locale>.json under `input.head.*`. `prompt`, `download` and the button labels are shown by the shell at the matching moment;
// `STATUS_KEY` maps each status the loop reports to the key to show (none when off; `tracking` is a short "ready").
import type { HeadStatus } from './types';

export const HEAD_KEY = {
  prompt: 'input.head.prompt',
  download: 'input.head.download',
  start: 'input.head.start',
  stop: 'input.head.stop',
  pause: 'input.head.pause',
  resume: 'input.head.resume',
  recalibrate: 'input.head.recalibrate',
} as const;

export const STATUS_KEY: Readonly<Record<HeadStatus, string | null>> = {
  off: null,
  loading: 'input.head.loading',
  calibrating: 'input.head.calibrate',
  tracking: 'input.head.ready',
  lost: 'input.head.lost',
  paused: 'input.head.paused',
  denied: 'input.head.denied',
  unavailable: 'input.head.unavailable',
};
