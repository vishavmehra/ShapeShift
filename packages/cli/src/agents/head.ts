// The head-pointer agent (testing.md section 9): it runs the product's own head pipeline, not a model of it. Core's
// `createPipeline` (input/head/pipeline.ts) gets one frame per 1000 / HEAD_FPS_TARGET ms, each a head pose, and does what
// it does for a visitor: map the pose to the screen with the calibrated gain, smooth it with the One Euro filter
// (ONE_EURO_MIN_CUTOFF_HZ, ONE_EURO_BETA), snap to the nearest target with the magnet (radius and hysteresis), and run the dwell
// (DWELL_MS, then DWELL_COOLDOWN_MS). Both axes. The agent only supplies the head: a person aims at the middle of the
// target they want, with an aim offset held for the whole attempt and a jitter on every frame, both Gaussian with sigma px
// on each axis (the sweep of REGRESSION_SIGMA_PX). The pose is the screen pixel put through the inverse of the product's
// own mapping, so the sigma is in screen pixels at the pointer, before the filter.
// An attempt moves the pointer from the last target (Fitts time, a straight line, frame by frame), then holds for
// AGENTS.head.holdDwells dwell windows. A target that fires is a hit if it is the wanted one, a wrong activation if not (it costs an
// undo hit); no fire is a miss; the agent re-aims and gives up after `triesPerTarget` attempts. Time is the frames used.
// Targets: one rectangle per row of every field, as wide as the screen between gaps and one target tall, stacked at the
// pitch; the wanted rectangle is the middle row of its field; then the screen's button and any secondary buttons below it.
// ponytail: the targets are as wide as the screen, so the x axis matters only through the magnet's 2-D distance; a page taller
// than the viewport is laid out in a taller virtual viewport (the product scrolls). Upgrade with the real card widths.
import { DWELL_MS, HEAD_CALIBRATION_SAMPLES, HEAD_FPS_TARGET, HEAD_GAIN, HEAD_POSE_HALF_RANGE } from '../../../core/src/config/thresholds';
import { DEFAULT_PIPELINE, createPipeline } from './head-core';
import type { HeadTarget, PipelineParams } from './head-core';
import type { ChunkParams, FieldMetric } from '../../../core/src/layout/chunk';
import { AGENTS } from '../search/config';
import { normal } from './draws';
import type { Draws } from './draws';
import { fitts } from './pointer';
import type { Run } from './pointer';

const FRAME_MS = 1000 / HEAD_FPS_TARGET;
const NEUTRAL = { x: 0.5, y: 0.5 } as const;

interface Layout {
  readonly targets: readonly HeadTarget[];
  /** The wanted target of each hit, in order: the middle row of every field, then the button. */
  readonly wanted: readonly { readonly id: string; readonly x: number; readonly y: number }[];
  readonly heightPx: number;
}

function layoutOf(page: readonly FieldMetric[], p: ChunkParams, viewport: { w: number; h: number }): Layout {
  const pitch = p.widthPx + p.gapPx;
  const rect = (row: number): HeadTarget['rect'] => ({ x: p.gapPx, y: row * pitch, w: Math.max(1, viewport.w - 2 * p.gapPx), h: p.widthPx });
  const targets: HeadTarget[] = [];
  const wanted: { id: string; x: number; y: number }[] = [];
  const add = (row: number, want: boolean): void => {
    const r = rect(row);
    const id = `r${row}`;
    targets.push({ id, rect: r, enabled: true, visible: true });
    if (want) wanted.push({ id, x: r.x + r.w / 2, y: r.y + r.h / 2 });
  };
  let row = 0;
  for (const m of page) {
    const rows = Math.max(1, Math.round(m.rows));
    for (let i = 0; i < rows; i += 1) add(row + i, i === Math.floor(rows / 2));
    row += rows;
  }
  add(row, true);
  for (let i = 0; i < (p.extraRows ?? 0); i += 1) add(row + 1 + i, false);
  return { targets, wanted, heightPx: Math.max(viewport.h, (row + 2 + (p.extraRows ?? 0)) * pitch) };
}

function trialOf(lay: Layout, p: ChunkParams, d: Draws, sigmaPx: number, trial: number, params: PipelineParams): Run {
  const vw = d.viewport.w;
  const vh = lay.heightPx;
  const pipe = createPipeline(params);
  pipe.calibrate(Array.from({ length: HEAD_CALIBRATION_SAMPLES }, () => NEUTRAL));
  // The inverse of core's mapPose (mirror on): the pose that puts the pointer on this pixel.
  const k = HEAD_GAIN / HEAD_POSE_HALF_RANGE;
  const wm = Math.max(1, vw - 1);
  const hm = Math.max(1, vh - 1);
  const poseAt = (x: number, y: number): { x: number; y: number } => ({ x: NEUTRAL.x - (x - wm / 2) / ((wm / 2) * k), y: NEUTRAL.y + (y - hm / 2) / ((hm / 2) * k) });
  const holdFrames = Math.round((AGENTS.head.holdDwells * DWELL_MS) / FRAME_MS);
  const pitch = p.widthPx + p.gapPx;
  let clock = 0;
  let prev = { x: vw / 2, y: 0 };
  const frame = (x: number, y: number): string | null =>
    pipe.frame({ t: (clock += FRAME_MS), pose: poseAt(x, y), viewport: { w: vw, h: vh }, targets: lay.targets }).fired;
  frame(prev.x, prev.y); // the filter starts where the pointer is
  clock = 0;
  let ms = 0;
  let misses = 0;
  let wrong = 0;
  for (const [i, want] of lay.wanted.entries()) {
    let done = false;
    for (let attempt = 0; attempt < AGENTS.triesPerTarget && !done; attempt += 1) {
      const aim = { x: want.x + sigmaPx * normal(d, trial, i, attempt, 0), y: want.y + sigmaPx * normal(d, trial, i, attempt, 1) };
      const approach = Math.max(1, Math.ceil(fitts(p, Math.hypot(aim.x - prev.x, aim.y - prev.y)) / FRAME_MS));
      const started = clock;
      let fired: string | null = null;
      for (let f = 1; f <= approach + holdFrames && fired === null; f += 1) {
        const share = Math.min(1, f / approach);
        const x = prev.x + (aim.x - prev.x) * share + sigmaPx * normal(d, trial, i, attempt, 2, f);
        const y = prev.y + (aim.y - prev.y) * share + sigmaPx * normal(d, trial, i, attempt, 3, f);
        fired = frame(x, y);
      }
      ms += clock - started;
      prev = aim;
      if (fired === want.id) done = true;
      else {
        misses += 1;
        if (fired !== null) {
          wrong += 1;
          ms += fitts(p, pitch) + DWELL_MS; // undo the wrong activation: go back and dwell on it again
        }
      }
    }
    if (!done) return { ms, completed: false, misses, wrong };
  }
  return { ms, completed: true, misses, wrong };
}

const signature = (page: readonly FieldMetric[], p: ChunkParams, sigmaPx: number): string =>
  `${page.map((m) => `${m.rows}/${m.options}`).join(',')}|${p.widthPx}|${p.gapPx}|${p.a}|${p.b}|${p.extraRows ?? 0}|${sigmaPx}`;

/** One page of a layout, every trial, at one sigma. A page's result does not depend on the others, so it is kept (by page and parameters) for the archive. */
export function headPageRuns(page: readonly FieldMetric[], p: ChunkParams, d: Draws, sigmaPx: number, params: PipelineParams = DEFAULT_PIPELINE): readonly Run[] {
  const key = params === DEFAULT_PIPELINE ? signature(page, p, sigmaPx) : undefined;
  const kept = key === undefined ? undefined : (d.memo.get(key) as readonly Run[] | undefined);
  if (kept !== undefined) return kept;
  const lay = layoutOf(page, p, d.viewport);
  const runs = Array.from({ length: AGENTS.trials }, (_, trial) => trialOf(lay, p, d, sigmaPx, trial, params));
  if (key !== undefined) d.memo.set(key, runs);
  return runs;
}

/** A whole layout: the trial's pages one after another; the run stops at the first screen the agent cannot finish. */
export function headRuns(pages: readonly (readonly FieldMetric[])[], p: ChunkParams, d: Draws, sigmaPx: number, params: PipelineParams = DEFAULT_PIPELINE): Run[] {
  const perPage = pages.map((page) => headPageRuns(page, p, d, sigmaPx, params));
  return Array.from({ length: AGENTS.trials }, (_, t) => {
    let ms = 0;
    let misses = 0;
    let wrong = 0;
    for (const runs of perPage) {
      const r = runs[t] as Run;
      ms += r.ms;
      misses += r.misses;
      wrong += r.wrong;
      if (!r.completed) return { ms, completed: false, misses, wrong };
    }
    return { ms, completed: true, misses, wrong };
  });
}
