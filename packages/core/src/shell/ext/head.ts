// The head pointer on the shell's extension hooks (D-151, accessibility 8E, 2.5.4). The control is <ss-head-control>; this
// file only connects it to the page the shell runs:
//   boot       make the control (it is in the footer strip) and its controller, and hand them the shell's words and the way to load
//   screen     the words are looked up again (a mode switch may have changed the language)
//   stop       the camera and the model are released
// OFF. The extension never starts the head pointer: the control offers it, and only the visitor's second tap (after the
// consent line with the size of the download) fetches the model and asks for the camera (head-controller.ts, 2.5.4). A
// page that does not register this extension has no head pointer at all.
// A rest on a control presses it as a click does, through the intent bus (`bus.note('head')`, then a click on the real
// control, D-115). It never accepts a write or an irreversible step: the runtime's accept button is never a target (D-48).
// The chunk comes in through `load` (the page: `() => import('./shapeshift/shapeshift-head.js')`), so this file has no
// dynamic import of its own and stays out of the way of the S1 guard.
import type { Flags } from '../../config/flags';
import { DEVICE_MEMORY_LOW_GB } from '../../config/thresholds';
import type { CopyLookup } from '../../input/controls/control-view';
import { createHeadController, type HeadChunk } from '../../input/controls/head-controller';
import { isLowMemory, readDeviceMemory } from '../../input/controls/device-memory';
import { defineSsHeadControl, type SsHeadControl } from '../../input/controls/ss-head-control';
import type { ShellExtension } from '../extensions';
import { refusedHandler, type RefusedContext } from './refused';

type HeadElement = HTMLElement & Pick<SsHeadControl, 'copy' | 'flags' | 'controller' | 'update'>;

export interface HeadExtensionOptions {
  /** `() => import('./shapeshift/shapeshift-head.js')`. Rejects when the script cannot be had (the control says so in words). */
  readonly load: () => Promise<HeadChunk>;
  /** Which controls are offered (config/flags.ts); absent: the defaults. Offered is not on: the visitor turns it on. */
  readonly flags?: Flags;
  /** Controls the pointer must never press, as a CSS selector (for example one that starts a write). Absent: the built-in rules only. */
  readonly block?: string;
  /** The visitor's gain, an ability setting. */
  readonly gain?: number;
  /** Also called (with nothing about the file) when the model failed its hash check, after which the pointer stays off (models.md section 6). The shell notes `ss.fallback{tier:"model-integrity"}` either way. */
  readonly onRefused?: () => void;
  /** The device memory in GB at or under which the first tap shows a warning and fetches nothing until the visitor goes on (T-540). Default: DEVICE_MEMORY_LOW_GB (performance.md 9B); a page or a test may pass another. */
  readonly lowMemoryGb?: number;
  /** The element to use. Default `<ss-head-control>`; tests pass a plain element. */
  readonly makeControl?: (doc: Document) => HeadElement;
}

const makeDefault = (doc: Document): HeadElement => {
  defineSsHeadControl();
  return doc.createElement('ss-head-control');
};

export function headExtension(options: HeadExtensionOptions): ShellExtension {
  let control: HeadElement | null = null;
  let lookup: CopyLookup | undefined;
  return {
    onBoot(ctx: RefusedContext) {
      const el = (options.makeControl ?? makeDefault)(ctx.root.ownerDocument);
      const words: CopyLookup = (key, values) => ctx.copyFor(ctx.site.locale())(key, values);
      lookup = words;
      if (options.flags !== undefined) el.flags = options.flags;
      el.copy = words;
      el.controller = createHeadController({
        load: options.load,
        bus: ctx.bus,
        onChange: el.update,
        onRefused: refusedHandler(ctx, options.onRefused),
        lowMemory: isLowMemory(readDeviceMemory(ctx.root.ownerDocument.defaultView?.navigator), options.lowMemoryGb ?? DEVICE_MEMORY_LOW_GB),
        ...(options.block === undefined ? {} : { block: options.block }),
        ...(options.gain === undefined ? {} : { gain: options.gain }),
      });
      control = el;
      return () => {
        el.controller?.act('stop'); // releases the camera and the model; a no-op when it was never on
        el.remove();
        control = null;
        lookup = undefined;
      };
    },
    footerControls: () => (control === null ? [] : [control]),
    onScreen() {
      if (control !== null && lookup !== undefined) control.copy = lookup; // words again, in the language now shown
    },
  };
}
