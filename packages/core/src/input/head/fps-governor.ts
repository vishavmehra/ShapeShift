// The head loop's frame rate under a CPU budget (T-501, T-166; performance.md 6.2: "30 fps target, drop to 15 fps above CPU budget";
// PF-08: the loop uses at most 30% of one core). Pure: the clock readings come in as arguments and every number is a parameter
// (config/thresholds.ts supplies them), so this file has none of its own.
//
// What "CPU" means here: the time the loop's own work (the landmarker and the pipeline, on the main thread) took, as a fraction of the
// time that went by. It is a cheap proxy that needs no browser API. PF-08 (tests/perf/pf-08-head-loop.spec.ts) measures the real figure.
// A window of recent frames is kept; once it spans `windowMs` and the busy fraction is over `budget`, the gap between processed frames
// grows from 1/fullFps to 1/lowFps. The drop is final until `reset()` (a stop, a pause or a new calibration): a loop that went back
// up on a quiet second would go over budget again the next, and a pointer that changes speed every second is worse than a slower
// steady one. The skipped frames are not processed at all, so the saving is real; it is never a change of what a rest on a control does
// (dwell is measured in time, not frames).

export interface GovernorParams {
  /** Frames per second while the budget holds. */
  readonly fullFps: number;
  /** Frames per second once it did not. */
  readonly lowFps: number;
  /** The most the loop's own work may take, as a fraction of one core (0.3 is 30 percent). */
  readonly budget: number;
  /** How long a stretch of frames must be before it can be judged, in ms. */
  readonly windowMs: number;
}

export interface FpsGovernor {
  /** The least time between two processed frames right now, in ms. Callers allow a little under this for timer jitter. */
  gapMs(): number;
  /** One processed frame: when it started (the frame's own timestamp) and how long the work took, both in ms. */
  record(startMs: number, workMs: number): void;
  /** True once the loop has dropped to the lower rate. */
  degraded(): boolean;
  reset(): void;
}

interface Sample {
  readonly start: number;
  readonly work: number;
}

export function createFpsGovernor(p: GovernorParams): FpsGovernor {
  let samples: Sample[] = [];
  let low = false;

  return {
    gapMs: () => 1000 / (low ? p.lowFps : p.fullFps),
    degraded: () => low,
    reset() {
      samples = [];
      low = false;
    },
    record(startMs, workMs) {
      if (low || !Number.isFinite(startMs) || !Number.isFinite(workMs) || workMs < 0) return;
      const last = samples.at(-1);
      if (last !== undefined && startMs < last.start) samples = []; // a clock that went backwards starts the judging again
      samples.push({ start: startMs, work: workMs });
      // Drop what is older than the window, but keep the newest frame that is outside it so the span covers the whole window.
      while (samples.length > 2 && startMs - (samples[1]?.start ?? startMs) >= p.windowMs) samples.shift();
      const first = samples[0];
      if (first === undefined) return;
      const span = startMs + workMs - first.start;
      if (span < p.windowMs) return; // not enough to judge yet
      const busy = samples.reduce((sum, s) => sum + s.work, 0);
      if (busy / span > p.budget) low = true;
    },
  };
}
