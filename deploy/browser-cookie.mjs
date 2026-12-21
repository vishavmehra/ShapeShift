#!/usr/bin/env node
// Does the ss_sid session cookie work in a real browser engine, on first load, through whatever sits in front of the proxy?
//   node deploy/browser-cookie.mjs <base url> [--engines chromium,firefox,webkit]
// For each engine: open <base>/ (a fresh profile, so this is a first load), POST /llm/v1/session from the page, check the cookie
// the browser kept, then POST an empty chat body from the page: 400 means the browser sent the cookie back (the proxy got past its
// cookie check and refused the body); 401 means it did not. No model is called. Prints no cookie value.
// This is the proof the listing relay (deploy/listing/) needs, because its Origin and Set-Cookie handling is only known to work
// once it has run in a browser: SameSite=Strict, Secure and the Origin header all matter here. Works on any origin that serves /llm/v1.
// VERIFY IN BROWSER: results in all three engines on the deployed listing (first preview deploy).
import { chromium, firefox, webkit } from '@playwright/test';

const ENGINES = { chromium, firefox, webkit };
const argv = process.argv.slice(2);
const base = (argv.find((a) => /^https?:\/\//.test(a)) ?? '').replace(/\/$/, '');
const names = (argv.includes('--engines') ? argv[argv.indexOf('--engines') + 1] : 'chromium,firefox,webkit').split(',');
if (!base || names.some((n) => !(n in ENGINES))) {
  console.error('usage: node deploy/browser-cookie.mjs <base url> [--engines chromium,firefox,webkit]');
  process.exit(2);
}
const secure = new URL(base).protocol === 'https:';

let failed = 0;
for (const name of names) {
  const problems = [];
  let browser;
  try {
    browser = await ENGINES[name].launch();
    const context = await browser.newContext();
    const page = await context.newPage();
    await page.goto(`${base}/`, { waitUntil: 'load' });
    const post = (path, body) => page.evaluate(async ([p, b]) => (await fetch(p, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: b })).status, [path, body]);
    const boot = await post('/llm/v1/session', undefined);
    if (boot !== 204) problems.push(`session answered ${boot}, expected 204`);
    const cookie = (await context.cookies(base)).find((c) => c.name === 'ss_sid');
    if (!cookie) problems.push('no ss_sid cookie kept');
    else {
      if (!cookie.httpOnly) problems.push('cookie is not HttpOnly');
      if (cookie.sameSite !== 'Strict') problems.push(`cookie SameSite is ${cookie.sameSite}`);
      if (secure && !cookie.secure) problems.push('cookie is not Secure on https');
    }
    const chat = await post('/llm/v1/chat/completions', '{}');
    if (chat !== 400) problems.push(`empty chat body answered ${chat}, expected 400 (401 = the cookie was not sent back)`);
    const visible = await page.evaluate(() => document.cookie.includes('ss_sid'));
    if (visible) problems.push('script can read the cookie (document.cookie)');
  } catch (e) {
    problems.push(`engine failed: ${String(e.message).split('\n')[0]}`);
  } finally {
    await browser?.close();
  }
  if (problems.length > 0) failed += 1;
  console.log(`${problems.length === 0 ? 'ok  ' : 'FAIL'} ${name} on ${base}${problems.length === 0 ? '' : `: ${problems.join('; ')}`}`);
}
process.exit(failed === 0 ? 0 : 1);
