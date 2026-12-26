// `?ss_debug=1` (debug/debug-flag.ts; T-701): on only for exactly one `1`, and only in a build that allows it.
import { describe, expect, it } from 'vitest';
import { isDebugRequested } from '../../src/debug/debug-flag';

describe('isDebugRequested', () => {
  it.each(['?ss_debug=1', '?a=b&ss_debug=1', '?ss_debug=1&a=b', 'ss_debug=1'])('a build that allows it: %s turns it on', (search) => {
    expect(isDebugRequested(search, true)).toBe(true);
  });

  it.each(['?ss_debug=1', '?ss_debug=1&ss_debug=1', '', '?ss_debug=0'])('production, or any build that does not allow it: %j turns nothing on', (search) => {
    expect(isDebugRequested(search, false)).toBe(false);
  });

  it.each(['', '?', '?ss_debug', '?ss_debug=', '?ss_debug=0', '?ss_debug=true', '?ss_debug=01', '?ss_debug=1&ss_debug=1', '?ss_debug=1&ss_debug=0', '?SS_DEBUG=1', '?xss_debug=1'])(
    'the wrong link %j fails closed',
    (search) => {
      expect(isDebugRequested(search, true)).toBe(false);
    },
  );
});
