// D-77: the Trusted Types policy and the sandbox port accept only the same-origin audit-axe.js URL.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { isAxeScriptUrl } from '../../src/audit/axe-url';

const ORIGIN = 'https://seabreeze.example';
const ok = (u: string): boolean => isAxeScriptUrl(u, ORIGIN);

describe('isAxeScriptUrl', () => {
  it('accepts the same-origin audit-axe.js, absolute or relative, at any directory', () => {
    for (const u of [
      'https://seabreeze.example/shapeshift/audit-axe.js',
      '/audit-axe.js',
      'shapeshift/audit-axe.js',
      'https://seabreeze.example/audit-axe.js',
    ]) expect(ok(u), u).toBe(true);
  });

  it('rejects another origin, scheme, port, userinfo, query, hash or file name', () => {
    for (const u of [
      'https://evil.example/audit-axe.js',
      'http://seabreeze.example/audit-axe.js',
      'https://seabreeze.example:8443/audit-axe.js',
      'https://seabreeze.example@evil.example/audit-axe.js',
      'https://user:pw@seabreeze.example/audit-axe.js',
      'https://user@seabreeze.example/audit-axe.js',
      'https://:pw@seabreeze.example/audit-axe.js',
      '//evil.example/audit-axe.js',
      'https://seabreeze.example/audit-axe.js?x=1',
      'https://seabreeze.example/audit-axe.js#x',
      'https://seabreeze.example/audit-axe.min.js',
      'https://seabreeze.example/evil-audit-axe.js',
      'https://seabreeze.example/audit-axe.js/../evil.js',
      'https://seabreeze.example/audit-axe.js/more',
      'javascript:alert(1)',
      'data:text/javascript,alert(1)',
      'blob:https://seabreeze.example/1234',
      '',
      '   ',
    ]) expect(ok(u), u).toBe(false);
  });

  it('refuses everything when the page origin is opaque (file: or sandboxed)', () => {
    expect(isAxeScriptUrl('/audit-axe.js', 'null')).toBe(false);
    expect(isAxeScriptUrl('file:///x/audit-axe.js', 'null')).toBe(false);
  });

  it('property: any URL on another host fails, whatever the path', () => {
    fc.assert(
      fc.property(fc.domain(), fc.webPath(), (host, path) => {
        fc.pre(host !== 'seabreeze.example');
        return !ok(`https://${host}${path}/audit-axe.js`);
      }),
      { numRuns: 200 },
    );
  });
});
