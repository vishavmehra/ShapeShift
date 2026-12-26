// T-457 (performance.md §9.3 mobile): the voice model download shows progress as a bar AND as percent text, announced at every 25 percent.
// The control draws the bar (`progress`, 0 to 1) and, in its status line, the percent as text (voice-view.ts `percentStep`; copy key
// `input.voice.status.installing_percent` with a ⟦N1⟧ value), in whole steps of PROGRESS_STEP_PERCENT (25, performance.md 9.3), so a screen
// reader hears four short announcements and not a stream (ANNOUNCE_MIN_GAP_MS, config §10B). Built by b4b; the case was `it.fails` until then.
import { describe, expect, it } from 'vitest';
import { voiceView } from '../../../src/input/controls/voice-view';
import type { VoiceUi } from '../../../src/input/controls/voice-view';

const installing = (progress: number | undefined): VoiceUi => ({ status: 'installing', progress, sizeMb: 40, message: undefined });

describe('the voice download progress (T-457)', () => {
  it('shows the bar while installing and nothing otherwise', () => {
    expect(voiceView(installing(0.5)).progress).toBe(0.5);
    expect(voiceView(installing(undefined)).progress).toBe(0);
    expect(voiceView({ status: 'ready', progress: 0.5, sizeMb: 40, message: undefined }).progress).toBeUndefined();
    expect(voiceView({ status: 'needs-install', progress: undefined, sizeMb: 40, message: undefined }).progress).toBeUndefined();
  });

  it('says it is downloading, in a status line (text, not colour alone)', () => {
    expect(voiceView(installing(0.3)).status).toEqual({ key: 'input.voice.status.installing_percent', values: { percent: 25 } });
  });

  // The status carries the percent, rounded down to a step of 25, and changes only at a step.
  it('names the percent in the status line, in steps of 25: 0, 25, 50, 75, 100', () => {
    const percent = (p: number): unknown => (voiceView(installing(p)).status as { values?: { percent?: number } } | undefined)?.values?.percent;
    expect([0.1, 0.26, 0.49, 0.5, 0.76, 1].map(percent)).toEqual([0, 25, 25, 50, 75, 100]);
  });
});
