// BROWSER ONLY. While the head pointer sets its centre, a ring and a dot in the middle of the screen show where to
// look. The words ("Look at the middle of the screen and keep your head still.") are the status line; this is
// only the target for the eyes, so it is hidden from assistive technology. Built with createElement and the style
// object (R4), system colours so every theme and forced colours show it (the same as the pointer, head/ring.ts), never
// animated, and it takes no clicks. The dot is centred inside the ring (a transformed parent is the containing block
// of a fixed child), so one pair of rules places both.
export interface CalibrationMark {
  show(on: boolean): void;
}

const RING_PX = 56;
const DOT_PX = 16;
const BORDER_PX = 4;

export function createCalibrationMark(doc: Document): CalibrationMark {
  let mark: HTMLDivElement | undefined;
  const make = (size: number, border: string, background: string): HTMLDivElement => {
    const el = doc.createElement('div');
    const css = {
      position: 'fixed',
      left: '50%',
      top: '50%',
      width: `${size}px`,
      height: `${size}px`,
      transform: 'translate(-50%, -50%)',
      'box-sizing': 'border-box',
      'border-radius': '50%',
      'pointer-events': 'none',
      border,
      background,
    };
    for (const [k, v] of Object.entries(css)) el.style.setProperty(k, v);
    return el;
  };
  return {
    show(on) {
      if (!on) {
        mark?.remove();
        mark = undefined;
        return;
      }
      if (mark !== undefined) return;
      const ring = make(RING_PX, `${BORDER_PX}px solid ButtonText`, 'Canvas');
      ring.append(make(DOT_PX, `${BORDER_PX}px solid ButtonText`, 'Highlight'));
      mark = ring;
      mark.setAttribute('aria-hidden', 'true');
      mark.setAttribute('data-ss-calibration', '');
      mark.style.setProperty('z-index', '2147483647');
      doc.body.append(mark);
    },
  };
}
