// The Hindi-only reader's settings (T-634). CLI inputs, not engine thresholds (R9).
export const HINDI = {
  /** The locale the reader reads in: the copy table is core's `copy/hi.json` merged with the site's. */
  locale: 'hi',
  /** Where the reader's file goes, beside the other attest files. */
  file: 'hindi.json',
  /** The file's version: bump with a migration if the shape changes. */
  version: 1,
  /** A failing string is kept to this many characters in the file. */
  excerptChars: 60,
} as const;
