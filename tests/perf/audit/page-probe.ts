/**
 * Runs INSIDE the hotel page (Playwright's addInitScript serialises this function, so it uses nothing from this file).
 * It wraps the sandbox port the hotel builds (the hook line is injected into shaped-start.js by audit-breakdown.pw.ts, as
 * tests/perf/support/page.ts does for its audit timer) and records, per screen audit, where the time went:
 *   frameCssMs      new iframe parked and loaded, stylesheets loaded (up to the engine bundle's request), of which:
 *   iframeMs          open's start to the first stylesheet's request (the iframe made, appended and its first load)
 *   cssMs             first stylesheet request to the last stylesheet's last byte
 *   catalogFetchMs  engine bundle fetched into the frame        catalogExecMs  bundle run, catalog defined in the frame
 *   populateMs      tokens copied, screen mounted, analytic facts (everything between open and the axe call)
 *   axeLoadMs       audit-axe.js fetched, parsed and run in the frame        axeRunMs  axe.run on the screen
 * Variants change one thing each, to price a proposed fix without touching the product:
 *   shipped              the product as it is now (NEW-12): the hotel warms one frame before its data files load and every audit reuses it
 *   baseline             the product as it was: a new frame and a new axe load for every screen (the spec removes the hotel's warm-up line)
 *   reuse                one frame for every screen (the root emptied between screens); performance.md §4.2 "Reuse a single sandbox iframe"
 *   reuse+results        reuse, and axe told to build only violations and incomplete (`resultTypes`): same rules, less bookkeeping
 *   reuse+fragment       reuse, and axe told to look at the screen's own root, not the whole frame document (performance.md §4.2 "Restrict axe to the rendered
 *                        fragment"): the frame's fixed shell (title, lang, landmark) is then not checked, so this too is priced here, not proposed as is
 *   baseline+no-timeout, shipped+no-timeout, reuse+no-timeout   the same three with the engine's audit timeout lifted (the spec serves a copy of the bundle with a
 *                        2-minute timeout), so a slow engine's real durations show instead of a refused first screen. Measurement only.
 * Numbers and rule ids only (R6). Rows are read back as window.__ssRows.
 */
export type Variant = 'shipped' | 'baseline' | 'reuse' | 'reuse+results' | 'reuse+fragment' | 'baseline+no-timeout' | 'shipped+no-timeout' | 'reuse+no-timeout';
export interface Row {
  done: boolean;
  reused?: boolean;
  frameCssMs?: number;
  iframeMs?: number;
  cssMs?: number;
  catalogFetchMs?: number;
  catalogExecMs?: number;
  openMs?: number;
  populateMs?: number;
  axeLoadMs?: number;
  axeRunMs?: number;
  axeMs?: number;
  totalMs?: number;
  /** Rule ids that failed or could not be decided, so variants can be compared screen by screen. */
  verdict?: string;
  /** How many rules passed: the sandbox reads "nothing passed, failed or was undecided" as a failed audit (axe-runner.ts summariseAxe). */
  passes?: number;
}

export function pageProbe(arg: { variant: string; tags: readonly string[] }): void {
  if (window.top !== window) return;
  interface Frame { document: Document; root: HTMLElement; destroy(): void }
  interface Spec { lang: string; dir: string }
  interface Result { violations: { id: string }[]; incomplete: { id: string }[]; passes: unknown[] }
  interface Axe { run(context: Document | { include: Element[] }, options: unknown): Promise<Result> }
  interface Port { open(spec: Spec): Promise<Frame>; runAxe(frame: Frame): Promise<unknown> }
  const rows: Row[] = [];
  const byFrame = new WeakMap<object, { row: Row; t0: number; opened: number }>();
  (window as unknown as { __ssRows: Row[] }).__ssRows = rows;
  const name = arg.variant.replace('+no-timeout', '');
  const product = name === 'baseline' || name === 'shipped'; // the port's own open and axe run, only timed
  const reuse = !product;
  const custom = !product && name !== 'reuse';
  const tags = [...arg.tags];
  const options = { runOnly: { type: 'tag', values: tags }, ...(name === 'reuse+results' ? { resultTypes: ['violations', 'incomplete'] } : {}) };
  const ids = (list: { id: string }[]): string => list.map((r) => r.id).sort().join(',');

  (window as unknown as { __ssWrapSandbox: (port: Port) => void }).__ssWrapSandbox = (port) => {
    const open = port.open.bind(port);
    const runAxe = port.runAxe.bind(port);
    let kept: Promise<Frame> | null = null;

    port.open = async (spec) => {
      const row: Row = { done: false };
      rows.push(row);
      const t0 = performance.now();
      let frame: Frame;
      if (reuse && kept !== null) {
        frame = await kept;
        frame.root.replaceChildren();
        frame.document.documentElement.lang = spec.lang;
        frame.document.documentElement.dir = spec.dir;
        row.reused = true;
      } else {
        const pending = open(spec);
        if (reuse) kept = pending;
        frame = await pending;
      }
      const opened = performance.now();
      row.openMs = opened - t0;
      if (row.reused !== true) {
        // The frame's own resource timings, put on this page's clock: where inside `open` the engine bundle was asked for and arrived.
        const win = frame.document.defaultView;
        const entries = (win?.performance.getEntriesByType('resource') ?? []) as PerformanceResourceTiming[];
        const bundle = entries.find((e) => e.name.endsWith('/shapeshift.js'));
        const sheets = entries.filter((e) => e.name.endsWith('.css'));
        if (win !== null && win !== undefined && bundle !== undefined) {
          const shift = win.performance.timeOrigin - performance.timeOrigin;
          if (sheets.length > 0) {
            row.iframeMs = shift + Math.min(...sheets.map((e) => e.startTime)) - t0;
            row.cssMs = Math.max(...sheets.map((e) => e.responseEnd)) - Math.min(...sheets.map((e) => e.startTime));
          }
          row.frameCssMs = shift + bundle.startTime - t0;
          row.catalogFetchMs = bundle.responseEnd - bundle.startTime;
          row.catalogExecMs = opened - (shift + bundle.responseEnd);
        }
      }
      const view: Frame = reuse ? { document: frame.document, root: frame.root, destroy: () => frame.root.replaceChildren() } : frame;
      byFrame.set(view, { row, t0, opened });
      return view;
    };

    port.runAxe = async (frame) => {
      const seen = byFrame.get(frame);
      const begun = performance.now();
      if (seen !== undefined) seen.row.populateMs = begun - seen.opened; // open's end to the axe call: tokens, mount, facts
      const win = frame.document.defaultView as (Window & { axe?: Axe }) | null;
      let results: Result;
      let defined = 0;
      if (custom) {
        if (win === null) throw new Error('no frame window');
        if (win.axe === undefined) {
          await new Promise<void>((resolve, reject) => {
            const script = frame.document.createElement('script');
            script.src = `${location.origin}/shapeshift/audit-axe.js`;
            script.onload = () => resolve();
            script.onerror = () => reject(new Error('axe did not load'));
            frame.document.head.append(script);
          });
          defined = performance.now();
        }
        if (win.axe === undefined) throw new Error('axe did not load');
        results = await win.axe.run(name === 'reuse+fragment' ? { include: [frame.root] } : frame.document, options);
      } else {
        if (win !== null && win.axe === undefined) {
          // axe assigns window.axe when its script has run: that moment ends "load".
          Object.defineProperty(win, 'axe', {
            configurable: true,
            get: () => undefined,
            set: (value: unknown) => {
              defined = performance.now();
              Object.defineProperty(win, 'axe', { value, writable: true, configurable: true, enumerable: true });
            },
          });
        }
        results = (await runAxe(frame)) as typeof results;
      }
      const ended = performance.now();
      if (seen !== undefined) {
        const row = seen.row;
        row.axeMs = ended - begun;
        if (defined !== 0) {
          row.axeLoadMs = defined - begun;
          row.axeRunMs = ended - defined;
        } else row.axeRunMs = ended - begun; // axe was already there
        row.totalMs = ended - seen.t0;
        row.verdict = `${ids(results.violations)}|${ids(results.incomplete)}`;
        row.passes = results.passes.length;
        row.done = true;
      }
      return results;
    };
  };
}
