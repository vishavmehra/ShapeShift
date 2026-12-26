// The dwell ring and pointer dot: native elements, hidden from assistive technology, never parsed from a string.
import { describe, expect, it } from 'vitest';
import { createPainter, type PaintDoc, type PaintEl } from '../../../src/input/head/ring';

class El implements PaintEl {
  readonly props = new Map<string, string>();
  readonly attrs = new Map<string, string>();
  removed = false;
  readonly style = { setProperty: (n: string, v: string): void => void this.props.set(n, v) };
  setAttribute(n: string, v: string): void {
    this.attrs.set(n, v);
  }
  remove(): void {
    this.removed = true;
  }
}

function page(): { doc: PaintDoc<El>; made: El[]; appended: El[]; hosts: { current: { append(...n: El[]): void } }; body: { append(...n: El[]): void }; dialog: { append(...n: El[]): void } } {
  const made: El[] = [];
  const appended: El[] = [];
  const body = { append: (...n: El[]): void => void appended.push(...n) };
  const dialog = { append: (...n: El[]): void => void appended.push(...n) };
  const hosts = { current: body };
  const doc: PaintDoc<El> = {
    createElement: () => {
      const e = new El();
      made.push(e);
      return e;
    },
    host: () => hosts.current,
  };
  return { doc, made, appended, hosts, body, dialog };
}

describe('createPainter', () => {
  it('makes two native elements on first draw, hidden from AT and from the pointer', () => {
    const p = page();
    createPainter(p.doc).draw({ x: 100, y: 100 }, 0, false);
    expect(p.made).toHaveLength(2);
    for (const e of p.made) {
      expect(e.attrs.get('aria-hidden')).toBe('true');
      expect(e.props.get('pointer-events')).toBe('none');
      expect(e.props.get('position')).toBe('fixed');
    }
    expect(p.appended).toHaveLength(2);
  });

  it('centres the dot and the ring on the point', () => {
    const p = page();
    createPainter(p.doc).draw({ x: 200, y: 300 }, 0, false);
    const [dot, ring] = [p.made[0], p.made[1]];
    expect(dot?.props.get('transform')).toBe('translate(190px, 290px)'); // 20 px dot
    expect(ring?.props.get('transform')).toBe('translate(172px, 272px)'); // 56 px ring
  });

  it('the ring is hidden at 0 and sweeps with the progress; it never has a transition', () => {
    const p = page();
    const paint = createPainter(p.doc);
    paint.draw({ x: 0, y: 0 }, 0, false);
    const ring = p.made[1];
    expect(ring?.props.get('visibility')).toBe('hidden');
    paint.draw({ x: 0, y: 0 }, 0.5, false);
    expect(ring?.props.get('visibility')).toBe('visible');
    expect(ring?.props.get('background')).toContain('180deg');
    expect(ring?.props.get('transition')).toBe('none');
  });

  it('under reduced motion the ring fills in four fixed steps', () => {
    const p = page();
    const paint = createPainter(p.doc);
    const seen = [0.05, 0.3, 0.55, 0.8, 1].map((x) => {
      paint.draw({ x: 0, y: 0 }, x, true);
      return p.made[1]?.props.get('background');
    });
    expect(seen.map((s) => /(\d+)deg/.exec(s ?? '')?.[1])).toEqual(['90', '180', '270', '360', '360']);
  });

  it('goes into the open dialog while one is open, and back to <body> when it closes; not on every frame', () => {
    const p = page();
    const paint = createPainter(p.doc);
    paint.draw({ x: 1, y: 1 }, 0, false);
    paint.draw({ x: 2, y: 2 }, 0, false);
    expect(p.appended).toHaveLength(2); // mounted once
    p.hosts.current = p.dialog;
    paint.draw({ x: 3, y: 3 }, 0, false);
    paint.draw({ x: 4, y: 4 }, 0, false);
    expect(p.appended).toHaveLength(4); // moved once
    p.hosts.current = p.body;
    paint.draw({ x: 5, y: 5 }, 0, false);
    expect(p.appended).toHaveLength(6);
    expect(p.made).toHaveLength(2); // the same two elements throughout
  });

  it('clear removes both, and the next draw makes new ones', () => {
    const p = page();
    const paint = createPainter(p.doc);
    paint.draw({ x: 1, y: 1 }, 0, false);
    paint.clear();
    expect(p.made.every((e) => e.removed)).toBe(true);
    paint.draw({ x: 1, y: 1 }, 0, false);
    expect(p.made).toHaveLength(4);
    paint.clear();
    paint.clear(); // twice is harmless
  });
});
