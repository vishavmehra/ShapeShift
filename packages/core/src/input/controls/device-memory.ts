// Low-memory warning (T-540; performance.md 9B: "On low-memory devices (`navigator.deviceMemory` <= 2, where available), voice and head
// features show a warning before loading"). Pure. The limit is a threshold the caller passes (it is not a number of this file), and
// a browser that does not report its memory is never warned: "where available" is the rule, and guessing would warn people for nothing.
// The reading is rounded by the browser (0.25, 0.5, 1, 2, 4, 8 GB) and used here once, on this device, to choose a line of text. It is
// never stored, logged or sent (R6).

/**
 * `reading` is `navigator.deviceMemory`: a number of GB in Chromium, absent in Firefox and Safari.
 * VERIFY IN CHROMIUM: `navigator.deviceMemory` exists only there and only on a secure page (the hotel is served over https).
 */
export function isLowMemory(reading: unknown, limitGb: number | undefined): boolean {
  return limitGb !== undefined && typeof reading === 'number' && Number.isFinite(reading) && reading > 0 && reading <= limitGb;
}

/**
 * The reading of a `navigator`, or undefined when there is none. lib.dom has no `deviceMemory` (it is not in every browser), so the
 * property is looked for with `in` and read as unknown: no cast to `any`, and a navigator without it gives undefined.
 */
export function readDeviceMemory(nav: object | null | undefined): number | undefined {
  if (nav === null || nav === undefined || !('deviceMemory' in nav)) return undefined;
  const value: unknown = nav.deviceMemory;
  return typeof value === 'number' ? value : undefined;
}
