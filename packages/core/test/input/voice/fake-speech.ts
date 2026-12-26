// A stand-in for the browser's SpeechRecognition, so the recognizer and the session run with no
// browser. It records what it was asked (so a test can prove "on this device only") and lets the test
// play the browser's part: final results, interim guesses, errors, the end.
import type { WebSpeechCtor, WebSpeechInstance } from '../../../src/input/voice/web-speech';

export interface FakeOptions {
  /** The browser has no `processLocally` attribute at all (so a plain property would do nothing). */
  readonly noLocalAttribute?: boolean;
  /** The attribute exists but a write is ignored, so it never reads back true. */
  readonly ignoreLocalWrite?: boolean;
  /** What `SpeechRecognition.available` answers. A function runs instead; `'missing'` means no such static. */
  readonly availability?: unknown | 'missing' | (() => Promise<unknown>);
  readonly installResult?: unknown | 'missing';
  readonly startThrows?: boolean;
}

export interface LocalAsk {
  readonly langs: readonly string[];
  readonly processLocally: boolean;
}

export class FakeInstance implements WebSpeechInstance {
  lang = '';
  continuous = true;
  interimResults = true;
  maxAlternatives = 1;
  onresult: WebSpeechInstance['onresult'] = null;
  onerror: WebSpeechInstance['onerror'] = null;
  onend: WebSpeechInstance['onend'] = null;
  /** Type only: the real attribute is an accessor the fake puts on the prototype, which a class field would hide. */
  declare processLocally?: boolean;
  started = 0;
  stopped = 0;
  aborted = 0;
  startThrows = false;
  start(): void {
    if (this.startThrows) throw new Error('InvalidStateError');
    this.started += 1;
  }
  stop(): void {
    this.stopped += 1;
  }
  abort(): void {
    this.aborted += 1;
  }
  /** The browser delivers one finished result: the best guess first, then the others. */
  final(...guesses: readonly string[]): void {
    const result = Object.assign(
      guesses.map((transcript, i) => ({ transcript, confidence: 0.9 - i / 10 })),
      { isFinal: true },
    );
    this.onresult?.({ resultIndex: 0, results: [result] });
  }
  interim(text: string): void {
    const result = Object.assign([{ transcript: text, confidence: 0.5 }], { isFinal: false });
    this.onresult?.({ resultIndex: 0, results: [result] });
  }
  error(code: string): void {
    this.onerror?.({ error: code });
  }
  end(): void {
    this.onend?.();
  }
}

export interface Fake {
  readonly Ctor: WebSpeechCtor;
  readonly instances: FakeInstance[];
  readonly asked: { readonly available: LocalAsk[]; readonly install: LocalAsk[] };
  readonly last: () => FakeInstance;
}

export function fakeSpeech(o: FakeOptions = {}): Fake {
  const instances: FakeInstance[] = [];
  const asked = { available: [] as LocalAsk[], install: [] as LocalAsk[] };

  class Instance extends FakeInstance {
    constructor() {
      super();
      this.startThrows = o.startThrows === true;
      instances.push(this);
    }
  }
  if (o.noLocalAttribute !== true) {
    // Like the real thing: an accessor on the prototype, so `'processLocally' in instance` is true.
    const values = new WeakMap<object, boolean>();
    Object.defineProperty(Instance.prototype, 'processLocally', {
      get() {
        return values.get(this as object) ?? false;
      },
      set(v: boolean) {
        if (o.ignoreLocalWrite !== true) values.set(this as object, v);
      },
    });
  }
  const statics: Record<string, unknown> = {};
  if (o.availability !== 'missing') {
    statics['available'] = (ask: LocalAsk): Promise<unknown> => {
      asked.available.push(ask);
      return typeof o.availability === 'function' ? (o.availability as () => Promise<unknown>)() : Promise.resolve(o.availability ?? 'available');
    };
  }
  if (o.installResult !== 'missing') {
    statics['install'] = (ask: LocalAsk): Promise<unknown> => {
      asked.install.push(ask);
      return Promise.resolve(o.installResult ?? true);
    };
  }
  Object.assign(Instance, statics);
  const last = (): FakeInstance => {
    const i = instances[instances.length - 1];
    if (i === undefined) throw new Error('no recognizer was created');
    return i;
  };
  return { Ctor: Instance as unknown as WebSpeechCtor, instances, asked, last };
}
