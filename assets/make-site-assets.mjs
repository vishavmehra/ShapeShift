#!/usr/bin/env node
// Makes the two raster files each original site needs (tracker T-751, T-763; docs/assets.md A-04, A-06):
//   sites/<site>/favicon-32.png   the site's favicon.svg at 32 px
//   sites/<site>/og.png           1200x630 share image: the site name (its wordmark) beside its own artwork
//   node assets/make-site-assets.mjs          write both for the hotel and the taxi
// Needs Chromium (already a dev dependency through Playwright). System fonts only, no network. The site name comes from the site's
// glossary.json (names), so no word is typed here; the alt text for og.png is the copy key meta.og.alt, shown in the page head.
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const read = (path) => readFileSync(join(root, path), "utf8");
const name = (site, id) => JSON.parse(read(`sites/${site}/glossary.json`)).names[id].en;
const SITES = {
  hotel: { name: name("hotel", "hotel"), bg: "#f4f8f7", ink: "#10303a", font: '"Iowan Old Style", Palatino, Georgia, serif', art: read("sites/hotel/favicon.svg") },
  taxi: { name: name("taxi", "taxis"), bg: "#f4f6f8", ink: "#1c2329", font: '"Arial Black", "Segoe UI Black", Impact, system-ui, sans-serif', art: read("sites/taxi/img/vehicle-standard.svg") },
};

const sheet = ({ name, bg, ink, font, art }) => `<!doctype html><meta charset="utf-8"><style>
html,body{margin:0;width:1200px;height:630px;background:${bg};color:${ink}}
body{display:grid;grid-template-columns:1fr 440px;align-items:center;padding:0 90px;box-sizing:border-box;gap:40px}
h1{margin:0;font:700 112px/1.05 ${font};letter-spacing:-0.02em}
svg{width:100%;height:auto}</style><h1>${name}</h1><div>${art}</div>`;

const browser = await chromium.launch();
try {
  for (const [site, spec] of Object.entries(SITES)) {
    const page = await browser.newPage({ viewport: { width: 1200, height: 630 } });
    await page.setContent(sheet(spec));
    writeFileSync(join(root, `sites/${site}/og.png`), await page.screenshot({ type: "png" }));
    await page.setViewportSize({ width: 32, height: 32 });
    await page.setContent(`<style>html,body{margin:0;background:transparent}img{display:block;width:32px;height:32px}</style><img src="data:image/svg+xml;base64,${Buffer.from(read(`sites/${site}/favicon.svg`)).toString("base64")}">`);
    writeFileSync(join(root, `sites/${site}/favicon-32.png`), await page.screenshot({ type: "png", omitBackground: true }));
    await page.close();
  }
} finally {
  await browser.close();
}
