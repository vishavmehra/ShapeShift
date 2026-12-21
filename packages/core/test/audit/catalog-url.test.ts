// The audit frame may run the engine bundle (to register the catalog in its realm) and nothing else
// beyond audit-axe.js: the Trusted Types policy mints only these two URLs (D-77).
import { describe, expect, it } from 'vitest';
import { isAxeScriptUrl } from '../../src/audit/axe-url';
import { isCatalogScriptUrl } from '../../src/audit/dom-sandbox';

const ORIGIN = 'https://seabreeze.example';
const ok = (u: string): boolean => isCatalogScriptUrl(u, ORIGIN);

describe('isCatalogScriptUrl', () => {
  it('accepts the same-origin shapeshift.js, absolute or relative', () => {
    for (const u of ['https://seabreeze.example/shapeshift/shapeshift.js', '/shapeshift.js', 'shapeshift/shapeshift.js']) {
      expect(ok(u), u).toBe(true);
    }
  });

  it('rejects another origin, scheme, port, userinfo, query, hash or file name', () => {
    for (const u of [
      'https://evil.example/shapeshift.js',
      'http://seabreeze.example/shapeshift.js',
      'https://seabreeze.example:8443/shapeshift.js',
      'https://user:pw@seabreeze.example/shapeshift.js',
      '//evil.example/shapeshift.js',
      'https://seabreeze.example/shapeshift.js?x=1',
      'https://seabreeze.example/shapeshift.js#x',
      'https://seabreeze.example/shapeshift.min.js',
      'https://seabreeze.example/evil-shapeshift.js',
      'https://seabreeze.example/shapeshift.js/more',
      'javascript:alert(1)',
      'data:text/javascript,alert(1)',
      'blob:https://seabreeze.example/1234',
      '',
    ]) expect(ok(u), u).toBe(false);
  });

  it('is not the axe URL, and the axe URL is not this one: each policy rule stays narrow', () => {
    expect(isAxeScriptUrl('https://seabreeze.example/shapeshift.js', ORIGIN)).toBe(false);
    expect(ok('https://seabreeze.example/audit-axe.js')).toBe(false);
  });

  it('an opaque origin never matches', () => {
    expect(isCatalogScriptUrl('/shapeshift.js', 'null')).toBe(false);
  });
});
