// The head pointer's opt-in, step by step (no camera, no download, until the visitor says so twice):
//   open     the first tap: fetch the small script of the lazy chunk (this is all that is fetched) and show the
//            consent sentence with the size of the one-time download.
//   begin    the second tap: only now the model is fetched and checked and the camera is asked for.
//   cancel / stop / pause / resume / recalibrate    what each says. `stop` releases the camera and the model.
// Dwell only: there is no gesture accept (D-151). The pointer itself (filter, magnet, dwell, ring) is the chunk's
// `createHead`; this file only decides what the visitor is shown and when to call it. Nothing here touches a
// position, a frame or a pose, and no value is stored (R6). The chunk comes in through `load`, so this file has no
// import of its own and stays out of the way of the S1 guard.
import type { IntentBus } from '../intent-bus';
import type { HeadPointer } from '../head/loop';
import type { HeadStatus } from '../head/types';
import type { HeadPort, HeadUi } from './head-view';

/** What the lazy chunk (packages/core/head-entry/entry.ts) exports that this file uses. */
export interface HeadChunk {
  createHead(o: {
    readonly enabled: boolean;
    readonly bus: Pick<IntentBus, 'note'>;
    readonly onStatus: (status: HeadStatus) => void;
    readonly onRefused?: () => void;
    readonly gain?: number;
    readonly block?: string;
  }): HeadPointer;
  /** The one-time download in whole megabytes (for `input.head.download`). */
  readonly HEAD_DOWNLOAD_MB: number;
}

export interface HeadControllerDeps {
  /** `() => import('./shapeshift/shapeshift-head.js')` on the page. Rejects when the script cannot be had. */
  readonly load: () => Promise<HeadChunk>;
  readonly bus: Pick<IntentBus, 'note'>;
  /** Controls that must never be a dwell target (a CSS selector), for example one that starts a write. */
  readonly block?: string;
  /** The visitor's gain, an ability setting. */
  readonly gain?: number;
  /** The device reports little memory (device-memory.ts): the first tap shows a warning and fetches nothing until the visitor goes on (T-540). */
  readonly lowMemory?: boolean;
  /** The model failed its hash check (the status then says unavailable): the shell turns this into a log note (shell/ext/refused.ts). */
  readonly onRefused?: () => void;
  /** Called after every change of what is shown. */
  readonly onChange: () => void;
}

export function createHeadController(d: HeadControllerDeps): HeadPort {
  let phase: HeadUi['phase'] = 'idle';
  let status: HeadStatus = 'off';
  let sizeMb: number | undefined;
  let chunk: HeadChunk | undefined;
  let head: HeadPointer | undefined;
  let warned = false; // the low-memory warning has been answered with "go on"

  const change = (): void => d.onChange();

  function onStatus(next: HeadStatus): void {
    status = next;
    if (next === 'off' && phase === 'on') phase = 'idle'; // stop() ends here
    change();
  }

  async function open(): Promise<void> {
    if (phase !== 'idle' && phase !== 'failed') return;
    if (d.lowMemory === true && !warned) {
      phase = 'memory'; // before the small script is even fetched
      change();
      return;
    }
    if (chunk === undefined) {
      phase = 'fetching';
      change();
      try {
        chunk = await d.load();
      } catch {
        phase = 'failed';
        change();
        return;
      }
    }
    head ??= chunk.createHead({
      enabled: true, // the visitor asked: the build-time flag is for pages that never show this control
      bus: d.bus,
      onStatus,
      ...(d.onRefused === undefined ? {} : { onRefused: d.onRefused }),
      ...(d.gain === undefined ? {} : { gain: d.gain }),
      ...(d.block === undefined ? {} : { block: d.block }),
    });
    sizeMb = chunk.HEAD_DOWNLOAD_MB;
    phase = 'consent';
    change();
  }

  async function begin(): Promise<void> {
    const retry = phase === 'on' && status === 'denied';
    if (head === undefined || (phase !== 'consent' && !retry)) return;
    phase = 'on';
    change();
    try {
      await head.start(); // every outcome reaches `onStatus`: loading, calibrating, denied, unavailable
    } catch {
      onStatus('unavailable');
    }
  }

  function stop(): void {
    head?.stop();
    status = 'off';
    phase = 'idle';
    change();
  }

  return {
    ui: () => ({ phase, status, sizeMb }),
    act(action) {
      switch (action) {
        case 'open':
          void open();
          return;
        case 'proceed':
          if (phase !== 'memory') return;
          warned = true;
          phase = 'idle';
          void open();
          return;
        case 'begin':
          void begin();
          return;
        case 'cancel':
        case 'stop':
          stop();
          return;
        case 'pause':
          head?.pause();
          return;
        case 'resume':
          void head?.resume();
          return;
        case 'recalibrate':
          head?.recalibrate();
          return;
      }
    },
  };
}
