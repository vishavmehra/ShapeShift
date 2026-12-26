// BROWSER ONLY. The camera, opened only after the visitor asked for the head pointer (accessibility
// §8E, 2.5.4) and closed the moment it stops. Frames are read by the landmarker and dropped: nothing
// here records, stores or sends a frame (R6, models §5.2). Audio is never requested.
// VERIFY IN BROWSER: the error names below (NotAllowedError, SecurityError for a refusal; NotFoundError,
// NotReadableError, OverconstrainedError for no usable camera) and that a page `Permissions-Policy:
// camera=(self)` (sites/*/_headers) lets the prompt appear.
import { HEAD_FPS_TARGET, HEAD_VIDEO_HEIGHT, HEAD_VIDEO_WIDTH } from './config';

export interface StreamLike {
  getTracks(): ReadonlyArray<{ stop(): void }>;
}

export interface MediaDevicesLike {
  getUserMedia(constraints: MediaStreamConstraints): Promise<StreamLike>;
}

export type CameraResult =
  | { readonly ok: true; readonly stream: StreamLike; /** Stops every track. Safe to call twice. */ readonly stop: () => void }
  | { readonly ok: false; readonly reason: 'denied' | 'unavailable' };

const REFUSED = new Set(['NotAllowedError', 'SecurityError', 'PermissionDeniedError']);

export async function openCamera(devices: MediaDevicesLike | undefined): Promise<CameraResult> {
  if (devices === undefined) return { ok: false, reason: 'unavailable' };
  let stream: StreamLike;
  try {
    stream = await devices.getUserMedia({
      audio: false,
      video: {
        facingMode: 'user',
        width: { ideal: HEAD_VIDEO_WIDTH },
        height: { ideal: HEAD_VIDEO_HEIGHT },
        frameRate: { ideal: HEAD_FPS_TARGET },
      },
    });
  } catch (e) {
    const name = typeof e === 'object' && e !== null && 'name' in e ? String(e.name) : '';
    return { ok: false, reason: REFUSED.has(name) ? 'denied' : 'unavailable' };
  }
  let open = true;
  return {
    ok: true,
    stream,
    stop() {
      if (!open) return;
      open = false;
      for (const track of stream.getTracks()) track.stop();
    },
  };
}
