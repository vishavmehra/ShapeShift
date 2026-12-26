// Loading the model: same origin only, hash before use, the hashed bytes are the bytes used, and the
// MediaPipe calls (all injected) are made in order.
import { describe, expect, it } from 'vitest';
import { loadLandmarker, sameOrigin, type FaceLandmarkerLike, type HeadAssets, type LandmarkerDeps, type VisionModule } from '../../../src/input/head/landmarker';
import { mesh } from './fixtures';

const ORIGIN = 'https://shapeshift-hotel.pages.dev';
const BYTES = new Uint8Array([1, 2, 3, 4]);
const HASH = 'a'.repeat(64);
const ASSETS: HeadAssets = { wasmBase: '/models/mediapipe/wasm', modelUrl: '/models/face_landmarker.task', modelSha256: HASH };

interface Rig {
  readonly deps: LandmarkerDeps;
  readonly calls: string[];
  readonly created: Array<{ delegate: string; buffer: Uint8Array }>;
  readonly stamps: number[];
  readonly closed: { n: number };
}

function rig(o: { digest?: string; gpuFails?: boolean; cpuFails?: boolean; fetchFails?: boolean; detect?: () => ReturnType<FaceLandmarkerLike['detectForVideo']> } = {}): Rig {
  const calls: string[] = [];
  const created: Rig['created'] = [];
  const stamps: number[] = [];
  const closed = { n: 0 };
  const model: FaceLandmarkerLike = {
    detectForVideo: (_v, t) => {
      stamps.push(t);
      return o.detect?.() ?? { faceLandmarks: [mesh({ x: 0, y: 0 })] };
    },
    close: () => void (closed.n += 1),
  };
  const vision: VisionModule = {
    FilesetResolver: { forVisionTasks: async (base) => (calls.push(`wasm:${base}`), { base }) },
    FaceLandmarker: {
      createFromOptions: async (_fs, opt) => {
        calls.push(`create:${opt.baseOptions.delegate}`);
        created.push({ delegate: opt.baseOptions.delegate, buffer: opt.baseOptions.modelAssetBuffer });
        if ((opt.baseOptions.delegate === 'GPU' && o.gpuFails === true) || (opt.baseOptions.delegate === 'CPU' && o.cpuFails === true)) throw new Error('no');
        return model;
      },
    },
  };
  const deps: LandmarkerDeps = {
    origin: ORIGIN,
    loadVision: async () => (calls.push('vision'), vision),
    fetchBytes: async (url) => {
      calls.push(`fetch:${url}`);
      if (o.fetchFails === true) throw new Error('offline');
      return BYTES;
    },
    sha256: async () => o.digest ?? HASH,
  };
  return { deps, calls, created, stamps, closed };
}

describe('sameOrigin', () => {
  it.each([
    ['/models/x.task', true],
    ['models/x.task', true],
    [`${ORIGIN}/models/x.task`, true],
    ['https://cdn.jsdelivr.net/npm/x.task', false],
    ['http://shapeshift-hotel.pages.dev/x', false],
    ['//evil.example/x', false],
    ['https://shapeshift-hotel.pages.dev.evil.example/x', false],
  ])('%s -> %s', (url, expected) => {
    expect(sameOrigin(url, ORIGIN)).toBe(expected);
  });
});

describe('loadLandmarker', () => {
  it('fetches the model, checks the hash, then loads MediaPipe with the same bytes', async () => {
    const r = rig();
    const out = await loadLandmarker(ASSETS, r.deps);
    expect(out.ok).toBe(true);
    expect(r.calls).toEqual(['fetch:/models/face_landmarker.task', 'vision', 'wasm:/models/mediapipe/wasm', 'create:GPU']);
    expect(r.created[0]?.buffer).toBe(BYTES); // the hashed object itself, not a second download
  });

  it('a hash that does not match disables the feature and MediaPipe is never loaded', async () => {
    const r = rig({ digest: 'b'.repeat(64) });
    expect(await loadLandmarker(ASSETS, r.deps)).toEqual({ ok: false, reason: 'model-integrity' });
    expect(r.calls).toEqual(['fetch:/models/face_landmarker.task']);
  });

  it('a path on another origin, or a blank one, is refused before anything is fetched (never a CDN)', async () => {
    for (const bad of [{ modelUrl: 'https://cdn.example/face.task' }, { wasmBase: 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision/wasm' }, { modelSha256: 'not-a-hash' }, { modelSha256: HASH.toUpperCase() }, { modelUrl: '' }, { wasmBase: '' }, { wasmBase: '  ' }]) {
      const r = rig();
      expect(await loadLandmarker({ ...ASSETS, ...bad }, r.deps)).toEqual({ ok: false, reason: 'bad-config' });
      expect(r.calls).toEqual([]);
    }
  });

  it('falls back from the GPU to the CPU once; both failing is final', async () => {
    const cpu = rig({ gpuFails: true });
    expect((await loadLandmarker(ASSETS, cpu.deps)).ok).toBe(true);
    expect(cpu.created.map((c) => c.delegate)).toEqual(['GPU', 'CPU']);
    const none = rig({ gpuFails: true, cpuFails: true });
    expect(await loadLandmarker(ASSETS, none.deps)).toEqual({ ok: false, reason: 'unavailable' });
  });

  it('a download that fails, or a MediaPipe that will not load, is unavailable', async () => {
    expect(await loadLandmarker(ASSETS, rig({ fetchFails: true }).deps)).toEqual({ ok: false, reason: 'unavailable' });
    const r = rig();
    const broken: LandmarkerDeps = { ...r.deps, loadVision: async () => Promise.reject(new Error('chunk')) };
    expect(await loadLandmarker(ASSETS, broken)).toEqual({ ok: false, reason: 'unavailable' });
  });

  it('the default hash is a real SHA-256 (WebCrypto)', async () => {
    const abc = new Uint8Array([97, 98, 99]);
    const sha = 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad';
    const r = rig();
    const plain: LandmarkerDeps = { origin: r.deps.origin, loadVision: r.deps.loadVision, fetchBytes: r.deps.fetchBytes }; // no sha256: the real WebCrypto one
    const ok = await loadLandmarker({ ...ASSETS, modelSha256: sha }, { ...plain, fetchBytes: async () => abc });
    expect(ok.ok).toBe(true);
    expect(await loadLandmarker(ASSETS, { ...plain, fetchBytes: async () => abc })).toEqual({ ok: false, reason: 'model-integrity' });
  });

  it('detect returns the first face, gives MediaPipe strictly increasing times, and closes the model', async () => {
    const r = rig();
    const out = await loadLandmarker(ASSETS, r.deps);
    if (!out.ok) throw new Error('not loaded');
    expect(out.landmarker.detect({}, 100.9)?.length).toBe(468);
    out.landmarker.detect({}, 100.9);
    out.landmarker.detect({}, 100.2); // the clock repeated or went back
    out.landmarker.detect({}, 250);
    expect(r.stamps).toEqual([100, 101, 102, 250]);
    expect(out.landmarker.detect({}, Number.NaN)).toBeNull();
    out.landmarker.close();
    expect(r.closed.n).toBe(1);
  });

  it('no face, or a MediaPipe that throws on a frame, is a frame with no face', async () => {
    const none = await loadLandmarker(ASSETS, rig({ detect: () => ({ faceLandmarks: [] }) }).deps);
    const boom = await loadLandmarker(ASSETS, rig({ detect: () => { throw new Error('bad frame'); } }).deps);
    if (!none.ok || !boom.ok) throw new Error('not loaded');
    expect(none.landmarker.detect({}, 1)).toBeNull();
    expect(boom.landmarker.detect({}, 1)).toBeNull();
  });
});
