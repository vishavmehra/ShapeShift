// The camera: opened only when asked, refusals are told apart from "no camera", and stop() releases every track.
import { describe, expect, it } from 'vitest';
import { openCamera, type MediaDevicesLike } from '../../../src/input/head/camera';

const named = (name: string): Error => Object.assign(new Error('x'), { name });

function devices(fail?: Error): { md: MediaDevicesLike; asked: MediaStreamConstraints[]; stopped: number[] } {
  const asked: MediaStreamConstraints[] = [];
  const stopped: number[] = [];
  const md: MediaDevicesLike = {
    getUserMedia: async (c) => {
      asked.push(c);
      if (fail !== undefined) throw fail;
      return { getTracks: () => [0, 1].map((n) => ({ stop: () => void stopped.push(n) })) };
    },
  };
  return { md, asked, stopped };
}

describe('openCamera', () => {
  it('asks for a small front camera and never for audio', async () => {
    const d = devices();
    const r = await openCamera(d.md);
    expect(r.ok).toBe(true);
    expect(d.asked).toHaveLength(1);
    expect(d.asked[0]).toEqual({ audio: false, video: { facingMode: 'user', width: { ideal: 320 }, height: { ideal: 240 }, frameRate: { ideal: 30 } } });
  });

  it('stop() stops every track, once', async () => {
    const d = devices();
    const r = await openCamera(d.md);
    if (!r.ok) throw new Error('not open');
    expect(d.stopped).toEqual([]);
    r.stop();
    r.stop();
    expect(d.stopped).toEqual([0, 1]);
  });

  it.each([
    ['NotAllowedError', 'denied'],
    ['SecurityError', 'denied'],
    ['NotFoundError', 'unavailable'],
    ['NotReadableError', 'unavailable'],
    ['OverconstrainedError', 'unavailable'],
  ])('%s -> %s', async (name, reason) => {
    expect(await openCamera(devices(named(name)).md)).toEqual({ ok: false, reason });
  });

  it('a page with no camera API is unavailable, and a throw that is not an Error is too', async () => {
    expect(await openCamera(undefined)).toEqual({ ok: false, reason: 'unavailable' });
    const md: MediaDevicesLike = { getUserMedia: () => Promise.reject('nope') };
    expect(await openCamera(md)).toEqual({ ok: false, reason: 'unavailable' });
  });
});
