/**
 * <ss-head-control> : the opt-in for the head pointer. Shell chrome, not a ScreenPlan node.
 *
 * Off until the visitor asks, twice (head-controller.ts): the first tap fetches the small script and shows the
 * consent sentence with the size of the one-time download; the second starts the download, the camera and the
 * calibration. While the centre is being set, a ring and a dot mark the middle of the screen and the status line says
 * what to do. Dwell only (D-151). Every state is a line of text (head-view.ts), every action a real button.
 * Light DOM; the buttons are the catalog's `ss-button`, so the pointer itself can press them (and "Turn off").
 *
 * Properties (set by the shell, not attributes): `copy`, and `controller`, a `HeadPort` made by
 * `createHeadController` with this element's `render` as its `onChange`.
 */
import { headView, type HeadPort, type HeadUi } from './head-view';
import { createCalibrationMark, type CalibrationMark } from './calibration-mark';
import type { ControlView } from './control-view';
import { InputControl } from './input-control';

export class SsHeadControl extends InputControl {
  protected readonly flag = 'ss.head';
  #port: HeadPort | undefined;
  #mark: CalibrationMark | undefined;

  get controller(): HeadPort | undefined {
    return this.#port;
  }
  set controller(port: HeadPort | undefined) {
    this.#port = port;
    this.render();
  }

  /** Repaint after the controller changed: pass it as the controller's `onChange`. */
  readonly update = (): void => this.render();

  #ui(): HeadUi {
    return this.#port?.ui() ?? { phase: 'idle', status: 'off', sizeMb: undefined };
  }

  protected view(): ControlView {
    return headView(this.#ui());
  }

  protected override render(): void {
    super.render();
    const ui = this.#ui();
    this.#mark ??= createCalibrationMark(this.ownerDocument);
    this.#mark.show(this.isConnected && !this.hidden && ui.phase === 'on' && ui.status === 'calibrating');
  }

  protected act(action: string): void {
    this.#port?.act(action);
  }

  override disconnectedCallback(): void {
    super.disconnectedCallback();
    this.#mark?.show(false);
    this.#port?.act('stop'); // a control that leaves the page takes the camera with it
  }
}

export function defineSsHeadControl(): void {
  if (!customElements.get('ss-head-control')) customElements.define('ss-head-control', SsHeadControl);
}

declare global {
  interface HTMLElementTagNameMap {
    'ss-head-control': SsHeadControl;
  }
}
