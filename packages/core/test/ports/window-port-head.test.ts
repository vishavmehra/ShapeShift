// T-133 (constraints B-01, B-02; design-doc 5.3): a partner window opens only from the visitor's own press. The head pointer
// presses by script (`el.click()`), and a browser gives a window to a real tap or key only. window-port.test.ts proves the request
// carries `realGesture: true`; this runs the REAL head pointer (fake camera, fake page) against the dialog that request describes,
// and the real window prompt behind it, so the whole chain from dwell to `window.open` is one test.
import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import type { DialogDecision, DialogRequest } from '../../src/catalog/ss-dialog-presenter';
import { createWindowPrompt } from '../../src/ports/window-port';
import type { RuntimeActionWindowRequest } from '../../src/types/presenter';
import { box, FakeEl, poseAt } from '../input/head/fixtures';
import { K, tracking } from '../input/head/loop-rig';
import { FakeHost, testCopy } from './fake-dialog';

const TAXI = 'https://taxi.test';
const popup = {} as Window;
const request: RuntimeActionWindowRequest = {
  url: `${TAXI}/bridge/action-bridge.html`,
  origin: TAXI,
  brand: 'Harbour Taxis Assistant',
  signal: new AbortController().signal,
};
const centre = (el: FakeEl): { x: number; y: number } => ({ x: el.rect.left + el.rect.width / 2, y: el.rect.top + el.rect.height / 2 });

/**
 * The dialog as <ss-dialog-presenter> builds it from a request, in plain objects (there is no DOM here): the dialog carries
 * data-ss-real-gesture when the request says so, the accept button sits under data-ss-no-dwell, and a click on a button settles
 * the answer (decline first in the DOM). The presenter's source is pinned to these two rules below.
 */
class PresenterStandIn extends FakeHost {
  decline = new FakeEl(box(400, 300, 200, 80), [], 'decline');
  accept = new FakeEl(box(400, 420, 200, 80), ['[data-ss-no-dwell]'], 'accept');

  override present(shown: DialogRequest): Promise<DialogDecision> {
    this.requests.push(shown);
    if (shown.realGesture === true) for (const el of [this.decline, this.accept]) el.traits = [...el.traits, '[data-ss-real-gesture]'];
    return new Promise((resolve) => {
      this.decline.click = (): void => resolve('decline');
      this.accept.click = (): void => resolve('accept');
    });
  }
}

function ask() {
  const host = new PresenterStandIn();
  const open = vi.fn<(url: string, target: string, features: string) => Window | null>(() => popup);
  const prompt = createWindowPrompt({
    setPrompt: () => undefined, copy: testCopy(), peers: new Map([[TAXI, 'Harbour Taxis']]), host: () => host, open,
  });
  const settled = vi.fn();
  void prompt(request).then(settled, settled);
  return { host, open, settled };
}

describe('T-133: the head pointer cannot open a partner window', () => {
  it('dwelling on the dialog\'s buttons and on the "Open <site>" link, for as long as you like, answers nothing and opens nothing', async () => {
    const { host, open, settled } = ask();
    await Promise.resolve();
    expect(host.requests).toHaveLength(1);
    expect(host.requests[0]?.realGesture).toBe(true);

    const link = new FakeEl(box(400, 540, 200, 40), ['a[target="_blank"]'], 'link');
    const plain = new FakeEl(box(400, 640, 200, 80), [], 'plain'); // positive control: the same pointer does press a control it may
    const r = await tracking({ controls: [host.decline, host.accept, link, plain] });
    for (const el of [host.decline, host.accept, link]) r.frames(poseAt(centre(el), K), 300);
    expect(r.log).toEqual([]);
    expect(open).not.toHaveBeenCalled();
    expect(settled).not.toHaveBeenCalled();

    r.frames(poseAt(centre(plain), K), 300);
    expect(r.log).toEqual(['note:head']); // the pointer told the bus, then clicked the one control it may
    expect(plain.clicks).toBe(1);
    expect(open).not.toHaveBeenCalled();
    expect(settled).not.toHaveBeenCalled();
  });

  it('the visitor\'s own press on "Open the page" then opens it, once, and hands the window to the runtime', async () => {
    const { host, open, settled } = ask();
    await Promise.resolve();
    host.accept.click(); // a tap or key from the visitor
    await vi.waitFor(() => expect(settled).toHaveBeenCalledWith(popup));
    expect(open).toHaveBeenCalledExactlyOnceWith(`${TAXI}/bridge/action-bridge.html`, '_blank', expect.any(String));
  });

  it('a script\'s click reaches no window: the browser gives window.open nothing, so the dialog asks again and the next press must be real', async () => {
    // VERIFY IN BROWSER: window.open() from a click made by script, with no user activation, returns null in Chromium, Firefox and WebKit.
    let activation = false;
    const open = vi.fn(() => (activation ? popup : null));
    const host = new FakeHost();
    const presses = [false, true]; // a script's click, then the visitor's own
    host.answer = (): DialogDecision => {
      activation = presses.shift() ?? false;
      return 'accept';
    };
    const prompt = createWindowPrompt({ setPrompt: () => undefined, copy: testCopy(), peers: new Map([[TAXI, 'Harbour Taxis']]), host: () => host, open });
    expect(await prompt(request)).toBe(popup);
    expect(open).toHaveBeenCalledTimes(2);
    expect(host.requests).toHaveLength(2);
    expect(host.requests[1]?.paragraphs?.at(-1)).toMatch(/blocked the window/);
  });

  it('the stand-in follows the real presenter: its source sets data-ss-real-gesture from the request and puts accept under data-ss-no-dwell', () => {
    const source = readFileSync(new URL('../../src/catalog/ss-dialog-presenter.ts', import.meta.url), 'utf8');
    expect(source).toContain("if (request.realGesture === true) dialog.setAttribute('data-ss-real-gesture', '');");
    expect(source).toContain("accept.setAttribute('data-ss-no-dwell', '');");
    const targets = readFileSync(new URL('../../src/input/head/targets.ts', import.meta.url), 'utf8');
    expect(targets).toMatch(/const NOT_ENABLED = .*\[data-ss-real-gesture\].*a\[target="_blank"\]/);
  });
});
