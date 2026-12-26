// WCAG 2.2 contrast (1.4.3 text 4.5:1, 1.4.11 non-text 3:1) for the colour tokens in css/site.css, in light and in dark. Pure arithmetic
// from the stylesheet; no browser needed. The Steward's stylesheet says this file checks every pair (the hotel and taxi have the same test).
// --thread is decoration only (a stitched line, never text or a control edge), so it is not a pair.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const css = readFileSync(new URL("../css/site.css", import.meta.url), "utf8");
const [lightBlock, darkBlock] = css.split("@media (prefers-color-scheme: dark)");
const tokens = (block) => Object.fromEntries([...block.matchAll(/--([a-z-]+):\s*(#[0-9a-f]{6})/g)].map((m) => [m[1], m[2]]));
const light = tokens(lightBlock.split("*, *::before")[0]);
const dark = { ...light, ...tokens(darkBlock.split("*, *::before")[0]) };

const channel = (hex, i) => {
  const v = parseInt(hex.slice(1 + 2 * i, 3 + 2 * i), 16) / 255;
  return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
};
const luminance = (hex) => 0.2126 * channel(hex, 0) + 0.7152 * channel(hex, 1) + 0.0722 * channel(hex, 2);
const ratio = (a, b) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};

// [foreground token, background token, minimum ratio, where it is used]
const PAIRS = [
  ["ink", "bg", 4.5, "body text"],
  ["ink", "surface", 4.5, "text on panels, notices, footer"],
  ["soft", "bg", 4.5, "hints"],
  ["soft", "surface", 4.5, "hints on panels"],
  ["accent", "bg", 4.5, "links, current-page marker"],
  ["accent", "surface", 4.5, "links on panels"],
  ["accent-hover", "bg", 4.5, "link hover"],
  ["accent-hover", "surface", 4.5, "link hover on panels"],
  ["on-accent", "accent", 4.5, "primary button text"],
  ["on-accent", "accent-hover", 4.5, "primary button text on hover"],
  ["danger", "bg", 4.5, "key panel warning"],
  ["danger", "surface", 4.5, "warning on panels"],
  ["bg", "ink", 4.5, "skip link"],
  ["line", "bg", 3, "field and button borders"],
  ["line", "surface", 3, "borders on panels"],
  ["focus", "bg", 3, "focus ring"],
  ["focus", "surface", 3, "focus ring on panels"],
  ["accent", "bg", 3, "current-page marker, notice edge"],
];

for (const [scheme, palette] of [["light", light], ["dark", dark]]) {
  test(`contrast in ${scheme} mode`, () => {
    for (const [fg, bg, min, use] of PAIRS) {
      const r = ratio(palette[fg], palette[bg]);
      assert.ok(r >= min, `${scheme}: ${fg} on ${bg} is ${r.toFixed(2)}:1, needs ${min}:1 (${use})`);
    }
  });
}

test("every token a pair uses exists in both modes", () => {
  for (const [fg, bg] of PAIRS) for (const p of [light, dark]) assert.ok(p[fg] && p[bg], `${fg}/${bg}`);
});
