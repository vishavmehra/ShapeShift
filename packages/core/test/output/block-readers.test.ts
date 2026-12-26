// The read-aloud button after each text block (output/block-readers.ts; T-069, TD-45): shown when speech is on, and ALWAYS for a block whose text is the
// original copy because a model wording was refused; never in lean or with no device voice; a press reads exactly that block's text even while speech is
// off; while anything is read every button says "Stop reading" and a press stops it. DOM-free fakes (the node environment has no `Element`): the real
// elements are in the catalog and render suites.
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { setCatalogCopy } from '../../src/catalog/catalog-copy';
import en from '../../src/copy/en.json';
import { bindBlockReaders, type BlockReaderSpeech } from '../../src/output/block-readers';
import type { SpeechState } from '../../src/output/speech';

class FakeElement {
  tagName = 'DIV';
  hidden = true;
  attrs = new Map<string, string>();
  previousElementSibling: FakeElement | null = null;
  hasAttribute = (n: string): boolean => this.attrs.has(n);
  getAttribute = (n: string): string | null => this.attrs.get(n) ?? null;
  setAttribute = (n: string, v: string): void => void this.attrs.set(n, v);
  closest = (): FakeElement | null => (this.attrs.has('data-ss-read-block') ? this : null);
}

beforeAll(() => {
  Object.defineProperty(globalThis, 'Element', { value: FakeElement, configurable: true });
});

/** One block and the button after it, as the renderer draws them. */
function pair(o: { text: string; original?: boolean }): { block: FakeElement; button: FakeElement } {
  const block = new FakeElement();
  block.tagName = 'SS-TEXT-BLOCK';
  block.setAttribute('text', o.text);
  if (o.original === true) block.setAttribute('data-ss-original', '');
  const button = new FakeElement();
  button.setAttribute('data-ss-read-block', '');
  button.previousElementSibling = block;
  return { block, button };
}

function world(buttons: FakeElement[], initial: Partial<SpeechState> = {}) {
  let state: SpeechState = { enabled: false, available: true, voice: true, speaking: false, ...initial };
  const listeners = new Set<() => void>();
  const speech = {
    get state() {
      return state;
    },
    onChange: (l: () => void) => {
      listeners.add(l);
      return () => void listeners.delete(l);
    },
    speakBlock: vi.fn(),
    stop: vi.fn(),
  } satisfies BlockReaderSpeech;
  const clicks = new Map<string, (e: unknown) => void>();
  const root = {
    querySelectorAll: () => buttons,
    addEventListener: (t: string, f: (e: unknown) => void) => void clicks.set(t, f),
    removeEventListener: (t: string) => void clicks.delete(t),
    contains: (el: unknown) => buttons.includes(el as FakeElement),
  } as unknown as HTMLElement;
  return {
    speech,
    readers: bindBlockReaders(root, speech),
    set: (next: Partial<SpeechState>) => {
      state = { ...state, ...next };
      listeners.forEach((l) => l());
    },
    press: (button: FakeElement) => clicks.get('click')?.({ target: button }),
    pressing: () => clicks.has('click'),
  };
}

afterEach(() => setCatalogCopy(en));

describe('when the button shows', () => {
  it('a block of the screen\'s own wording: only once the visitor has turned speech on', () => {
    const { button } = pair({ text: 'Breakfast is 450 rupees.' });
    const w = world([button]);
    expect(button.hidden).toBe(true);
    w.set({ enabled: true });
    expect(button.hidden).toBe(false);
    w.set({ enabled: false });
    expect(button.hidden).toBe(true);
  });

  it('a block that is the original copy because a wording was refused: shown with speech off (TD-45)', () => {
    const { button } = pair({ text: 'The original sentence.', original: true });
    world([button]);
    expect(button.hidden).toBe(false);
  });

  it.each([
    ['lean, or no speech in this browser', { available: false }],
    ['no device-local voice for the language', { voice: false }],
  ])('never with %s, even for an original-text block and with speech on', (_name, state) => {
    const { button } = pair({ text: 'The original sentence.', original: true });
    world([button], { enabled: true, ...state });
    expect(button.hidden).toBe(true);
  });

  it('a button that does not follow a text block stays hidden', () => {
    const lone = new FakeElement();
    lone.setAttribute('data-ss-read-block', '');
    world([lone], { enabled: true });
    expect(lone.hidden).toBe(true);
  });

  it('sync() after a new screen is drawn shows the new original block', () => {
    const a = pair({ text: 'Own wording.' });
    const buttons = [a.button];
    const w = world(buttons);
    const b = pair({ text: 'Original.', original: true });
    buttons.push(b.button);
    w.readers.sync();
    expect([a.button.hidden, b.button.hidden]).toEqual([true, false]);
  });
});

describe('a press', () => {
  it('reads that block\'s own text, even with speech off, and nothing else', () => {
    const one = pair({ text: 'First block.', original: true });
    const two = pair({ text: 'Second block.', original: true });
    const w = world([one.button, two.button]);
    w.press(two.button);
    expect(w.speech.speakBlock).toHaveBeenCalledExactlyOnceWith('Second block.');
    expect(w.speech.stop).not.toHaveBeenCalled();
  });

  it('while anything is being read, every button says "Stop reading" and a press stops it instead of reading', () => {
    const one = pair({ text: 'First block.', original: true });
    const two = pair({ text: 'Second block.', original: true });
    const w = world([one.button, two.button]);
    expect(one.button.getAttribute('label')).toBe(en['speech.toggle'].text);
    w.set({ speaking: true });
    expect([one.button.getAttribute('label'), two.button.getAttribute('label')]).toEqual([en['speech.stop'].text, en['speech.stop'].text]);
    w.press(one.button);
    expect(w.speech.stop).toHaveBeenCalledTimes(1);
    expect(w.speech.speakBlock).not.toHaveBeenCalled();
    w.set({ speaking: false });
    expect(two.button.getAttribute('label')).toBe(en['speech.toggle'].text);
  });

  it('a click that is not on a read-aloud button does nothing', () => {
    const { button } = pair({ text: 'Text.', original: true });
    const w = world([button]);
    const other = new FakeElement();
    w.press(other);
    w.press(null as never);
    expect(w.speech.speakBlock).not.toHaveBeenCalled();
  });
});

describe('words and unbinding', () => {
  it('the label follows the catalog table when the language changes', () => {
    const { button } = pair({ text: 'Text.', original: true });
    world([button]);
    setCatalogCopy({ ...en, 'speech.toggle': { text: 'पढ़कर सुनाएँ' } });
    expect(button.getAttribute('label')).toBe('पढ़कर सुनाएँ');
  });

  it('unbind removes the click listener and stops following speech and copy', () => {
    const { button } = pair({ text: 'Text.' });
    const w = world([button]);
    w.readers.unbind();
    expect(w.pressing()).toBe(false);
    w.set({ enabled: true });
    expect(button.hidden).toBe(true);
    setCatalogCopy({ ...en, 'speech.toggle': { text: 'changed' } });
    expect(button.getAttribute('label')).toBe(en['speech.toggle'].text);
  });
});
