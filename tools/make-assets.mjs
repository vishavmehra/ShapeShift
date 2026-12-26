#!/usr/bin/env node
// Makes the README and submission images from the real sites (tracker T-332, T-341, T-342).
//
//   node tools/make-assets.mjs            serve the sites on local ports, take the screenshots, compose the images
//   node tools/make-assets.mjs --check    write nothing; exit 1 when an image has no alt text in assets/copy.en.json, a file is missing,
//                                         or the README does not carry an alt text
//
// Writes:
//   assets/screenshots/<scene>-1440.png and <scene>-390.png    six scenes, real pages at 1440x900 and 390x844 (Chromium)
//   assets/modes.png                                           the three modes side by side, from the 390 screenshots
//   assets/social/{og,devpost,youtube}.png                     share images with the tagline and the three modes
// Words on the composed images and every alt text are in assets/copy.en.json. Local fonts only. Uses Playwright (already a dev dependency).
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const at = (p) => join(root, p);
const copy = JSON.parse(readFileSync(at('assets/copy.en.json'), 'utf8'));
const t = (k) => { if (!(k in copy)) throw new Error(`assets/copy.en.json has no ${k}`); return copy[k]; };
const check = process.argv.includes('--check');

const SIZES = { 1440: { width: 1440, height: 900 }, 390: { width: 390, height: 844 } };
const SOCIAL = { og: [1200, 630], devpost: [1200, 800], youtube: [1280, 720] };
const MODES = ['lean', 'large-simple', 'one-step'];
// Same fixed day as the gate test (tests/support/hotel.ts), so dates on screen do not depend on when this runs.
const TODAY = '2026-12-21T09:00:00+05:30';
const SCENES = [
  { id: 'hotel-original', site: 'hotel', path: 'index.html' },
  { id: 'hotel-standard', site: 'hotel', path: 'index.html', mode: 'lean' },
  { id: 'hotel-large-simple', site: 'hotel', path: 'index.html', mode: 'large-simple' },
  { id: 'hotel-one-step', site: 'hotel', path: 'index.html', mode: 'one-step' },
  { id: 'conformance', site: 'hotel', path: 'conformance.html' },
  { id: 'steward', site: 'steward', path: 'index.html' },
];
const files = () => [
  ...SCENES.flatMap((s) => Object.keys(SIZES).map((w) => `assets/screenshots/${s.id}-${w}.png`)),
  'assets/modes.png',
  ...Object.keys(SOCIAL).map((n) => `assets/social/${n}.png`),
];

if (check) {
  const bad = files().filter((f) => !existsSync(at(f)) || !(`alt.${f.replace(/^assets\//, '').replace(/\.png$/, '')}` in copy));
  for (const f of bad) console.error(`FAIL ${f}: missing file or no alt.* entry in assets/copy.en.json`);
  // The README shows these images with these alt texts; they must not drift apart (the share images are not in the README).
  const readme = readFileSync(at('README.md'), 'utf8');
  for (const [k, v] of Object.entries(copy)) if (k.startsWith('alt.') && !k.startsWith('alt.social/') && !readme.includes(v)) { console.error(`FAIL README.md does not carry ${k}`); bad.push(k); }
  if (bad.length) process.exit(1);
  console.log(`ok ${files().length} images have alt text`);
  process.exit(0);
}

// ---- serve the sites (tests/support/serve.mjs: one origin per site, no network) ---------------------------------------
const BASE = Number(process.env.SS_ASSETS_PORT ?? 10770);
const ports = { hotel: BASE, steward: BASE + 1 };
const server = spawn(process.execPath, [at('tests/support/serve.mjs'), ...Object.entries(ports).map(([s, p]) => `${s}=${p}`)], { cwd: root, stdio: 'ignore' });
const stop = () => server.kill();
process.on('exit', stop);
for (let i = 0; i < 50; i += 1) {
  try { if ((await fetch(`http://127.0.0.1:${ports.hotel}/index.html`)).ok) break; } catch { /* not up yet */ }
  await new Promise((r) => setTimeout(r, 200));
}

const browser = await chromium.launch();
const shoot = async (scene, size, file) => {
  const context = await browser.newContext({ viewport: size, colorScheme: 'light', reducedMotion: 'reduce', deviceScaleFactor: 1 });
  const page = await context.newPage();
  await page.clock.install({ time: new Date(TODAY) });
  await page.goto(`http://localhost:${ports[scene.site]}/${scene.path}`, { waitUntil: 'networkidle' });
  if (scene.mode) {
    await page.locator(`[data-shaped-mode="${scene.mode}"]`).click();
    await page.locator('#ss-root').getByRole('heading', { level: 1 }).waitFor({ state: 'visible', timeout: 60_000 });
    await new Promise((r) => setTimeout(r, 1000)); // the first screen is audited before it is shown; let it settle
  }
  mkdirSync(dirname(at(file)), { recursive: true });
  await page.screenshot({ path: at(file) });
  await context.close();
};

for (const scene of SCENES) for (const [w, size] of Object.entries(SIZES)) await shoot(scene, size, `assets/screenshots/${scene.id}-${w}.png`);

// ---- composed images: a plain page with the real screenshots in it ----------------------------------------------------
const data = (f) => `data:image/png;base64,${readFileSync(at(f)).toString('base64')}`;
const phones = MODES.map((m) => ({ src: data(`assets/screenshots/${{ lean: 'hotel-standard', 'large-simple': 'hotel-large-simple', 'one-step': 'hotel-one-step' }[m]}-390.png`), name: t(`mode.${m}`) }));
const css = 'body{margin:0;font:600 26px/1.25 system-ui,"Segoe UI",Arial,sans-serif;color:#fff;background:#14213d}img{display:block;border:3px solid #fff;border-radius:14px}figure{margin:0}figcaption{margin-top:10px;font-size:inherit}.row{display:flex;gap:28px}';
const compose = async (file, [w, h], html) => {
  const page = await browser.newPage({ viewport: { width: w, height: h } });
  await page.setContent(`<!doctype html><meta charset="utf-8"><style>${css}</style>${html}`);
  await page.screenshot({ path: at(file) });
  await page.close();
};
const row = (height) => `<div class="row">${phones.map((p) => `<figure><img src="${p.src}" style="height:${height}px"><figcaption>${p.name}</figcaption></figure>`).join('')}</div>`;

mkdirSync(at('assets/social'), { recursive: true });
await compose('assets/modes.png', [1290, 1010], `<div style="padding:24px 36px"><div style="font-size:34px;margin-bottom:18px">${t('modes.title')}</div>${row(844)}</div>`);
for (const [name, size] of Object.entries(SOCIAL)) {
  const [w, h] = size;
  const brand = Math.round(Math.min(h * 0.1, w * 0.05));
  await compose(`assets/social/${name}.png`, size, `<div style="display:flex;align-items:center;justify-content:space-between;height:${h}px;box-sizing:border-box;padding:0 ${Math.round(w * 0.05)}px">
<div style="flex:0 0 ${Math.round(w * 0.37)}px"><div style="font-size:${brand}px;white-space:nowrap">${t('brand')}</div><div style="font-size:${Math.round(brand * 0.55)}px;font-weight:500;margin-top:12px">${t('tagline')}</div></div>
${row(Math.round(h * 0.5)).replace('class="row"', 'class="row" style="gap:16px;font-size:20px"')}</div>`);
}
await browser.close();
stop();
console.log(`wrote ${files().length} images; run with --check to verify alt text`);
