// The `?ss_debug=1` switch (technical-doc §8, security.md §4 "Debug panel: disabled in production"; T-696, T-701). Pure: the shell hands in the
// search string and the build flag, and nothing here reads a URL, storage or a clock. Like `?ss_fault=` and `?ss_session=`, it is off unless the BUILD
// asks for it (the generated flag `__SS_DEBUG__`: true only for SS_DEBUG=1 in a local or preview build, false in production; tools/lib/build-env.mjs), so a link that
// carries the parameter does nothing to a real visitor. Exactly one parameter with the value `1` turns it on: a repeated or other value shows nothing
// (fail closed).

export const DEBUG_PARAM = 'ss_debug';

/** True for a link that asks for the debug panel, in a build that allows it. */
export function isDebugRequested(search: string, allowed: boolean): boolean {
  if (!allowed) return false;
  const all = new URLSearchParams(search).getAll(DEBUG_PARAM);
  return all.length === 1 && all[0] === '1';
}
