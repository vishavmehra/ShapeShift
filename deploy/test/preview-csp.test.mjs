// T-615 (security.md section 8, "No inline script/style: CSP report-only in preview"): a preview deployment carries, next to each enforced page policy, a
// Report-Only copy of it without 'unsafe-inline' in style-src, so the browser console lists every inline style while visitors see the enforced policy only.
// Production (branch main) never gets it. No report endpoint: nothing leaves the page. Run: node --test deploy/test/preview-csp.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { REPORT_ONLY, parseHeaders, withReportOnly } from '../lib.mjs';
import { ROOT } from './static-server.mjs';

const file = (site) => readFileSync(join(ROOT, 'sites', site, '_headers'), 'utf8');
const SITES = ['hotel', 'steward', 'taxi'];
const cspOf = (rule) => rule.headers.find(([name]) => name === 'Content-Security-Policy')?.[1];

describe('withReportOnly on the real _headers files', () => {
  for (const site of SITES) {
    it(`${site}: each page policy that allows inline styles gains one Report-Only copy that does not`, () => {
      const before = parseHeaders(file(site));
      const after = parseHeaders(withReportOnly(file(site)));
      assert.equal(after.length, before.length, 'the same rules, none added or lost');
      let pages = 0;
      for (const [i, rule] of before.entries()) {
        const enforced = cspOf(rule);
        const reported = after[i].headers.filter(([name]) => name === REPORT_ONLY);
        if (enforced?.includes("style-src 'self' 'unsafe-inline'")) {
          pages += 1;
          assert.equal(reported.length, 1, rule.pattern);
          assert.equal(reported[0][1], enforced.replace("style-src 'self' 'unsafe-inline'", "style-src 'self'"), `${rule.pattern}: the copy differs in style-src only`);
          assert.doesNotMatch(reported[0][1], /unsafe-inline/);
          assert.equal(cspOf(after[i]), enforced, 'the enforced policy is untouched');
        } else assert.equal(reported.length, 0, `${rule.pattern} has no inline-style allowance, so nothing to report`);
      }
      assert.ok(pages >= 3, `${site}: found ${pages} page rules`);
    });

    it(`${site}: nothing else changes, no report endpoint is named, and the rule limits still hold`, () => {
      const out = withReportOnly(file(site));
      assert.equal(out.split('\n').filter((l) => !l.trimStart().startsWith(`${REPORT_ONLY}:`)).join('\n'), file(site), 'removing the new lines gives the committed file');
      assert.doesNotMatch(out, /report-uri|report-to|Reporting-Endpoints/i);
      assert.ok(Math.max(...out.split('\n').map((l) => l.length)) <= 2000);
      assert.ok(parseHeaders(out).length <= 100);
    });
  }

  it('a file that already reports is returned as it is (running twice adds nothing)', () => {
    const once = withReportOnly(file('hotel'));
    assert.equal(withReportOnly(once), once);
  });

  it('a rule with another policy, a CRLF line or no policy at all is left alone or kept intact', () => {
    assert.equal(withReportOnly("/x\n  Cache-Control: no-cache\n"), "/x\n  Cache-Control: no-cache\n");
    assert.equal(withReportOnly("/b/*\n  Content-Security-Policy: default-src 'self'; script-src 'self'\n"), "/b/*\n  Content-Security-Policy: default-src 'self'; script-src 'self'\n");
    const crlf = withReportOnly("/\r\n  Content-Security-Policy: style-src 'self' 'unsafe-inline'; img-src 'self'\r\n");
    assert.equal(crlf, `/\r\n  Content-Security-Policy: style-src 'self' 'unsafe-inline'; img-src 'self'\r\n  ${REPORT_ONLY}: style-src 'self'; img-src 'self'\r\n`);
  });
});

describe('deploy/stage.mjs applies it to a preview staging and to nothing else', () => {
  const stage = readFileSync(join(ROOT, 'deploy', 'stage.mjs'), 'utf8');
  it('only off the production branch, only in the staged copy, and before the rule limits are checked', () => {
    assert.match(stage, /export const PRODUCTION_BRANCH = 'main';/);
    assert.match(stage, /if \(branch !== PRODUCTION_BRANCH\) writeFileSync\(join\(dir, '_headers'\), withReportOnly\(readFileSync\(join\(dir, '_headers'\), 'utf8'\)\)\);/);
    assert.ok(stage.indexOf('withReportOnly(readFileSync') < stage.indexOf("const rules = parseHeaders(readFileSync(join(dir, '_headers')"), 'the limits see the final file');
    assert.match(stage, /const result = stage\(site, \{ branch \}\);/, 'the command line branch reaches the staging');
    assert.doesNotMatch(stage, /sites[^\n]*_headers['"`]\)?,[^\n]*withReportOnly/, 'the committed file is never rewritten');
  });
});
