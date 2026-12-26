// What an opt-in control shows, as plain data: the voice and head controls each turn their state into one of these
// (voice-view.ts, head-view.ts), and paint.ts puts it on the page. Types only. Every string is a copy KEY (R12); the
// painter resolves it with the shell's copy lookup and writes it with textContent (R4).

/** The shell's copy lookup (a resolved key, or undefined when the key is unknown). The same shape as ports' `CopyText`. */
export type CopyLookup = (key: string, values?: Readonly<Record<string, string | number>>) => string | undefined;

export interface CopyRef {
  readonly key: string;
  /** Fills the key's named placeholders (its `params`). */
  readonly values?: Readonly<Record<string, string | number>>;
}

export interface ControlButton {
  /** What the click means to the control's own code; written to `data-ss-input-action`. */
  readonly action: string;
  /** A copy key: the button's visible name (WCAG 2.5.3). */
  readonly label: string;
  /** Not now (a step is running): the button stays focusable and says why by pointing at the status line. */
  readonly busy?: boolean;
}

export interface ControlView {
  /** Plain paragraphs: the consent sentence, the size of a download. */
  readonly lines: readonly CopyRef[];
  /** The one line that changes (a polite live region). `undefined`: empty. */
  readonly status: CopyRef | undefined;
  /**
   * The status is the resting state ("Voice is off."), not news. Until the visitor presses a button in this control it is plain
   * text, so a new screen announces nothing (F11, flow.md §14); after the first press it is read like any other status.
   */
  readonly resting?: boolean;
  /** 0 to 1 while something downloads; `undefined` hides the bar. */
  readonly progress: number | undefined;
  /** In order. A button keeps its place between views, so focus stays where the visitor left it. */
  readonly buttons: readonly ControlButton[];
}
