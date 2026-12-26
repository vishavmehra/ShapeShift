// The whole head pointer with a fake camera, fake MediaPipe and a fake page: the flag, the opt-in, the
// calibration, one press per dwell, the guards, and the camera being released (R6, accessibility §8E).
import { describe, expect, it } from 'vitest';
import type { TargetIndex } from '../../../src/input/head/targets';
import type { HeadTarget } from '../../../src/input/head/types';
import { AT_BTN, K, NEUTRAL, rig, tracking } from './loop-rig';
import { box, FakeEl, poseAt, tgt } from './fixtures';

describe('the flag and the opt-in', () => {
  it('is off by default: start() does nothing, asks for no camera and loads nothing', async () => {
    const r = rig();
    expect(await r.h.start()).toEqual({ ok: false, reason: 'disabled' });
    expect(await rig({ enabled: false }).h.start()).toEqual({ ok: false, reason: 'disabled' });
    expect(r.state).toMatchObject({ media: 0, vision: 0 });
    expect(r.h.status()).toBe('off');
    expect(r.statuses).toEqual([]);
  });

  it('with the flag on, start() loads the model, opens the camera once, and starts calibrating', async () => {
    const r = rig({ enabled: true });
    expect(await r.h.start()).toEqual({ ok: true });
    expect(r.statuses).toEqual(['loading', 'calibrating']);
    expect(r.state).toMatchObject({ media: 1, vision: 1 });
    expect(r.video).toMatchObject({ muted: true, playsInline: true, playing: true });
    expect(await r.h.start()).toEqual({ ok: true }); // a second call changes nothing
    expect(r.state.media).toBe(1);
  });

  it('a refused camera is "denied", releases the model, and leaves the pointer off', async () => {
    const r = rig({ enabled: true, mediaFails: Object.assign(new Error('x'), { name: 'NotAllowedError' }) });
    expect(await r.h.start()).toEqual({ ok: false, reason: 'denied' });
    expect(r.h.status()).toBe('denied');
    expect(r.state.closed).toBe(1);
  });

  it('a model whose hash is wrong never reaches the camera', async () => {
    const r = rig({ enabled: true, digest: 'd'.repeat(64) });
    expect(await r.h.start()).toEqual({ ok: false, reason: 'model-integrity' });
    expect(r.h.status()).toBe('unavailable');
    expect(r.state).toMatchObject({ media: 0, vision: 0 });
  });

  // models.md section 6: a mismatch disables the feature AND is logged as ss.fallback{tier:"model-integrity"}. The pointer only says
  // "refused", with no argument: nothing about the file can reach the log from here (R6).
  it("a model whose hash is wrong is reported once, with nothing about the file; a good model and a refused camera are not", async () => {
    const refused: unknown[][] = [];
    const bad = rig({ enabled: true, digest: 'd'.repeat(64), onRefused: (...args) => void refused.push(args) });
    await bad.h.start();
    expect(refused).toEqual([[]]);
    const ok = rig({ enabled: true, onRefused: (...args) => void refused.push(args) });
    await ok.h.start();
    const denied = rig({ enabled: true, mediaFails: Object.assign(new Error('x'), { name: 'NotAllowedError' }), onRefused: (...args) => void refused.push(args) });
    await denied.h.start();
    expect(refused).toEqual([[]]); // still the one
  });

  it('an observer that throws changes nothing: the pointer is still unavailable and start still answers', async () => {
    const r = rig({ enabled: true, digest: 'd'.repeat(64), onRefused: () => { throw new Error('observer'); } });
    expect(await r.h.start()).toEqual({ ok: false, reason: 'model-integrity' });
    expect(r.h.status()).toBe('unavailable');
  });
});

describe('calibration and pressing', () => {
  it('stays calibrating until the head has held still for 30 frames, then tracks', async () => {
    const r = rig({ enabled: true });
    await r.h.start();
    r.frames(NEUTRAL, 29);
    expect(r.h.status()).toBe('calibrating');
    r.frames(NEUTRAL, 2);
    expect(r.h.status()).toBe('tracking');
    expect(r.statuses).toEqual(['loading', 'calibrating', 'tracking']);
  });

  it('a head that moves during calibration is not accepted; it starts the count again', async () => {
    const r = rig({ enabled: true });
    await r.h.start();
    for (let i = 0; i < 40; i++) r.frames({ x: i % 2 === 0 ? 0.15 : -0.15, y: 0 }, 1);
    expect(r.h.status()).toBe('calibrating');
    r.frames(NEUTRAL, 31);
    expect(r.h.status()).toBe('tracking');
  });

  it('resting on a button for a second presses it once, as head, and no more however long it rests', async () => {
    const r = await tracking();
    r.frames(AT_BTN, 20); // 680 ms
    expect(r.btn.clicks).toBe(0);
    r.frames(AT_BTN, 10);
    expect(r.log).toEqual(['note:head', 'click']); // the bus is told first, then the real control is clicked
    r.frames(AT_BTN, 200);
    expect(r.btn.clicks).toBe(1);
    expect(r.state.draws.at(-1)?.at).toEqual({ x: 500, y: 340 });
  });

  it('turning away before the time is up presses nothing', async () => {
    const r = await tracking();
    r.frames(AT_BTN, 20);
    r.frames(poseAt({ x: 50, y: 700 }, K), 60);
    expect(r.btn.clicks).toBe(0);
  });

  it('never presses a control under [data-ss-no-dwell] (the confirm dialog accept), however long the rest', async () => {
    const accept = new FakeEl(box(400, 300, 200, 80), ['[data-ss-no-dwell]'], 'accept');
    const r = await tracking({ controls: [accept] });
    r.frames(AT_BTN, 300);
    expect(accept.clicks).toBe(0);
    expect(r.log).toEqual([]);
  });

  it('drops a press when the page moved the control after the frame that chose it', async () => {
    let reads = 0;
    const moved = (): readonly HeadTarget[] => [tgt('btn', 400, 300, 200, 80)];
    const gone = (): readonly HeadTarget[] => [tgt('btn', 400, 700, 200, 80)];
    const pressed: string[] = [];
    // Reads 1 and 2 are the first read and the 500 ms refresh; read 3 is the fresh read made at the moment of the press.
    const targets: TargetIndex = { collect: () => (++reads < 3 ? moved() : gone()), press: (id) => (pressed.push(id), true) };
    const r = await tracking({ targets });
    r.frames(AT_BTN, 60);
    expect(reads).toBeGreaterThanOrEqual(3);
    expect(pressed).toEqual([]);
    expect(r.log).toEqual([]);
  });

  it('with no face the pointer freezes and the status says so; it presses nothing; a face brings it back', async () => {
    const r = await tracking();
    r.frames(AT_BTN, 10);
    const frozen = r.state.draws.at(-1)?.at;
    r.frames(null, 20); // 680 ms with no face
    expect(r.h.status()).toBe('lost');
    expect(r.state.draws.at(-1)?.at).toEqual(frozen);
    r.frames(AT_BTN, 5);
    expect(r.h.status()).toBe('tracking');
    expect(r.btn.clicks).toBe(0);
  });

  it('passes the reduced-motion setting to the ring, frame by frame', async () => {
    const r = await tracking();
    r.frames(AT_BTN, 3);
    expect(r.state.draws.at(-1)?.reduced).toBe(false);
    r.state.reduced = true;
    r.frames(AT_BTN, 3);
    expect(r.state.draws.at(-1)?.reduced).toBe(true);
  });

  it('recalibrate drops the centre: nothing is pressed until the head has held still again', async () => {
    const r = await tracking();
    r.h.recalibrate();
    expect(r.h.status()).toBe('calibrating');
    r.frames(AT_BTN, 28); // with the old centre this would have pressed the button at frame 25
    expect(r.btn.clicks).toBe(0);
    expect(r.h.status()).toBe('calibrating');
  });
});

describe('releasing the camera (R6)', () => {
  it('stop() stops the tracks, clears the video and the ring, closes the model and forgets the calibration', async () => {
    const r = await tracking();
    r.h.stop();
    expect(r.state).toMatchObject({ stopped: 1, closed: 1 });
    expect(r.state.cleared).toBeGreaterThanOrEqual(1);
    expect(r.video.srcObject).toBeNull();
    expect(r.video.pending).toBeUndefined();
    expect(r.h.status()).toBe('off');
    await r.h.start();
    expect(r.h.status()).toBe('calibrating'); // not tracking: the old centre is gone
  });

  it('stop() while the model is still loading closes the model and never opens the camera', async () => {
    const r = rig({ enabled: true });
    const started = r.h.start();
    r.h.stop();
    expect(await started).toEqual({ ok: false, reason: 'stopped' });
    expect(r.state).toMatchObject({ media: 0, closed: 1 });
    expect(r.h.status()).toBe('off');
  });

  it('stop() while the camera is still opening closes it as soon as it opens', async () => {
    let open: () => void = () => undefined;
    const r = rig({ enabled: true, hold: new Promise<void>((res) => (open = res)) });
    const started = r.h.start();
    for (let i = 0; i < 50 && r.state.media === 0; i++) await Promise.resolve(); // until getUserMedia has been asked
    r.h.stop();
    open();
    expect(await started).toEqual({ ok: false, reason: 'stopped' });
    expect(r.state).toMatchObject({ media: 1, stopped: 1, closed: 1 });
    expect(r.h.status()).toBe('off');
    expect(r.video.playing).toBe(false);
  });

  it('pause() releases the camera but keeps the model and the calibration; resume() opens it again and tracks at once', async () => {
    const r = await tracking();
    r.h.pause();
    expect(r.h.status()).toBe('paused');
    expect(r.state).toMatchObject({ stopped: 1, closed: 0 });
    expect(r.video.pending).toBeUndefined();
    expect(await r.h.resume()).toBe(true);
    expect(r.state.media).toBe(2);
    expect(r.h.status()).toBe('tracking');
    r.frames(AT_BTN, 40);
    expect(r.btn.clicks).toBe(1);
  });

  it('a hidden tab pauses it and a visible one resumes it; a pause the visitor chose stays', async () => {
    let flip: (hidden: boolean) => void = () => undefined;
    const r = await tracking({ watch: (cb) => ((flip = cb), () => undefined) });
    flip(true);
    expect(r.h.status()).toBe('paused');
    expect(r.state.stopped).toBe(1);
    flip(false);
    await Promise.resolve();
    await new Promise((res) => setTimeout(res, 0));
    expect(r.h.status()).toBe('tracking');
    r.h.pause();
    flip(true);
    flip(false);
    await new Promise((res) => setTimeout(res, 0));
    expect(r.h.status()).toBe('paused');
  });

  it('a frame that throws stops the camera rather than leave it on', async () => {
    const r = await tracking({ drawFails: true });
    r.frames(AT_BTN, 2);
    expect(r.h.status()).toBe('unavailable');
    expect(r.state.stopped).toBe(1);
    expect(r.video.pending).toBeUndefined();
  });
});
