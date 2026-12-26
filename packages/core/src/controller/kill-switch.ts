// The kill switch: a page opened with `?shapeshift=off` is the page as its site made it. The controller
// stays inert: it reads no profile, writes nothing, mounts no header control and shows no shaped screen.
// It is a property of that one address only (nothing is remembered), so it can never lock a visitor out
// of the original page, and removing the parameter brings everything back. Pure.
// Source: docs say only "kill-switch (?shapeshift=off, header control)"; the semantics here are the
// narrowest that match that line (scratchpad/integration/b1/docs.txt asks the docs to record them).
export const KILL_PARAM = 'shapeshift';
export const KILL_VALUE = 'off';

/** `search` is `location.search`, with or without the leading `?`. */
export function isKilled(search: string): boolean {
  return new URLSearchParams(search).getAll(KILL_PARAM).some((v) => v.trim().toLowerCase() === KILL_VALUE);
}
