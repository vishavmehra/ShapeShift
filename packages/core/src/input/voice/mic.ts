// The microphone for the on-device recognizer: open it, hand over raw samples, close it. Audio stays
// in this function's closure and the caller's memory; it is not written, sent or logged (R6).
// BROWSER GLUE, but the browser's objects come in through `MicEnv`, so a test passes fakes and the
// engine never names a global it must not (S1 allows no network or worker here, and there is none).
//
// The microphone is open only between `openMicrophone` and `close()`. The caller opens it when Talk is
// pressed and closes it on release, Stop, a screen change or Off; `close()` stops every track, so the
// browser's "recording" indicator goes out.
//
// ponytail: a ScriptProcessorNode (main thread, deprecated but alive in Chrome, Firefox and Safari)
// instead of an AudioWorklet, because a worklet needs its own script file served and allowed by the page
// CSP. Move to an AudioWorklet when the build ships one; only this file changes.
import type { VoiceError } from './recognizer';

// VERIFY IN BROWSER: every name below against the Web Audio and MediaDevices specs and the engines we
// ship to: getUserMedia({ audio: { channelCount } }); AudioContext.createMediaStreamSource,
// createScriptProcessor(frames, 1, 1), onaudioprocess with inputBuffer.getChannelData(0), the
// processor needing a connection to the destination before it fires (it writes silence, so nothing is
// heard), resume() after a gesture, and the context's own sampleRate being used as the capture rate
// (Firefox refuses to connect a stream to a context of another rate, so we never ask for 16 kHz here).
export interface MicTrackLike {
  stop(): void;
}
export interface MicStreamLike {
  getTracks(): readonly MicTrackLike[];
}
export interface MediaDevicesLike {
  getUserMedia(constraints: { readonly audio: { readonly channelCount: number } }): Promise<MicStreamLike>;
}
interface NodeLike {
  connect(destination: unknown): void;
  disconnect(): void;
}
export interface ProcessorLike extends NodeLike {
  onaudioprocess: ((event: { readonly inputBuffer: { getChannelData(channel: number): Float32Array } }) => void) | null;
}
export interface AudioContextLike {
  readonly sampleRate: number;
  readonly destination: unknown;
  createMediaStreamSource(stream: MicStreamLike): NodeLike;
  createScriptProcessor(frames: number, inputChannels: number, outputChannels: number): ProcessorLike;
  resume?(): Promise<void>;
  close(): Promise<void>;
}
export interface MicEnv {
  readonly mediaDevices: MediaDevicesLike;
  /** `() => new AudioContext()` (or the webkit name), built after the microphone was granted. */
  readonly createContext: () => AudioContextLike;
}

export interface MicSession {
  /** The rate of the samples as the device gives them, in Hz. */
  readonly sampleRate: number;
  /** One handler; each chunk is its own copy and may be kept. */
  onSamples(handler: (chunk: Float32Array) => void): void;
  /** Stop every track and tear the graph down. Safe to call twice. */
  close(): void;
}

/** A failed getUserMedia as a typed state. VERIFY IN BROWSER: the DOMException names, per the MediaDevices spec. */
export function micError(e: unknown): VoiceError {
  const name = typeof e === 'object' && e !== null && 'name' in e ? String((e as { name: unknown }).name) : '';
  if (name === 'NotAllowedError' || name === 'PermissionDeniedError' || name === 'SecurityError') return 'denied';
  if (name === 'NotFoundError' || name === 'DevicesNotFoundError' || name === 'OverconstrainedError') return 'no-mic';
  return 'failed';
}

/** Ask for the microphone and start capturing. `frames` is the buffer size (VOICE_CAPTURE_FRAMES). Rejects with the browser's error. */
export async function openMicrophone(env: MicEnv, frames: number): Promise<MicSession> {
  const stream = await env.mediaDevices.getUserMedia({ audio: { channelCount: 1 } });
  const release = (): void => {
    for (const track of stream.getTracks()) track.stop();
  };
  let context: AudioContextLike | undefined;
  try {
    context = env.createContext();
    const source = context.createMediaStreamSource(stream);
    const processor = context.createScriptProcessor(frames, 1, 1);
    let handler: ((chunk: Float32Array) => void) | undefined;
    // The browser reuses this buffer, so each chunk is copied before it leaves.
    processor.onaudioprocess = (event) => handler?.(event.inputBuffer.getChannelData(0).slice());
    source.connect(processor);
    processor.connect(context.destination);
    void context.resume?.().catch(() => undefined);
    const ctx = context;
    let closed = false;
    return {
      sampleRate: ctx.sampleRate,
      onSamples(h) {
        handler = h;
      },
      close() {
        if (closed) return;
        closed = true;
        handler = undefined;
        processor.onaudioprocess = null;
        source.disconnect();
        processor.disconnect();
        release();
        void ctx.close().catch(() => undefined);
      },
    };
  } catch (e) {
    release(); // never leave the microphone open because the graph could not be built
    void context?.close().catch(() => undefined);
    throw e;
  }
}
