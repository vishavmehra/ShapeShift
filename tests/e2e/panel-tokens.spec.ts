/**
 * panel-tokens (T-721; B-089, B-069, B-070): the assistant panel on each site's home page follows the
 * shaped mode's tokens: text size, target size and contrast.
 *
 * The panel is the reference runtime's chat UI in #agent-app, inside <main>, outside the render root
 * (#ss-root) that core writes the mode tokens on. Core does not yet write them on an ancestor of the
 * panel (scratchpad/integration/b15/shell-hook.txt), so this test stands in for that hook: it loads the
 * engine's own served stylesheet (shapeshift/shapeshift.css, the tokens.css rules) and writes the same
 * attributes and properties core's applyLook writes, on <body>. Nothing here proves the shell does it.
 *
 * Every number comes from the tokens: the text size is whatever --ss-text-base resolves to, the target
 * floor is LARGE_MODE_MIN_TARGET_PX, the contrast floor is --ss-contrast-min. Each test first measures the
 * panel with no mode (it must be below the floor, or the test would prove nothing), then with the mode.
 * The model is stubbed (tests/support/assistant.ts); no real model is called.
 */
import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { LARGE_MODE_MIN_TARGET_PX } from "../../packages/core/src/config/thresholds";
import { ask, openAssistant, stubModel } from "../support/assistant";
import { SITE_URLS } from "../support/sites";

type SiteName = "hotel" | "taxi";
const SITES: SiteName[] = ["hotel", "taxi"];
const REPLY =
  "The assistant answers here, and the answer is long enough to wrap onto a second line in the panel.";

interface Panel {
  /** Smallest text size in px among the visible text in the panel, and one element that has it. */
  text: { px: number; where: string };
  /** Smallest visible control (height) in px, and which one. */
  control: { px: number; where: string };
  /** Lowest contrast ratio among the visible, enabled text, and where. */
  contrast: { ratio: number; where: string };
  /** What the mode's tokens resolve to on <body>: text size (px), contrast floor and the page pair. */
  tokens: { textPx: number; contrastMin: number; bg: string; fg: string };
}

/** The same attributes and properties core's applyLook writes (shell/modes.ts), on <body>. */
async function putModeOnBody(
  page: Page,
  look: { mode: string; highContrast: boolean; targetPx: number },
): Promise<void> {
  await page.addStyleTag({ url: "shapeshift/shapeshift.css" });
  await page.evaluate((l) => {
    const body = document.body;
    body.setAttribute("data-ss-mode", l.mode);
    if (l.highContrast) body.setAttribute("data-ss-theme", "high-contrast");
    body.style.setProperty("--ss-target", `${l.targetPx}px`);
  }, look);
  // The runtime fades its panels (transition: all .15s): measure the colours it settles on, not a frame on the way.
  await page.evaluate(() =>
    Promise.all(document.getAnimations().map((a) => a.finished)),
  );
}

/** Measure the panel in the page: every visible piece of text and every visible control inside #agent-app. */
function measure(page: Page): Promise<Panel> {
  return page.evaluate((): Panel => {
    const rgba = (css: string): [number, number, number, number] => {
      const m = css.match(/rgba?\(([^)]+)\)/);
      const p = (m?.[1] ?? "0,0,0,0")
        .split(/[ ,/]+/)
        .filter(Boolean)
        .map(Number);
      return [p[0] ?? 0, p[1] ?? 0, p[2] ?? 0, p[3] ?? 1];
    };
    const lum = ([r, g, b]: number[]): number => {
      const f = (v: number): number => {
        const s = v / 255;
        return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
      };
      return 0.2126 * f(r ?? 0) + 0.7152 * f(g ?? 0) + 0.0722 * f(b ?? 0);
    };
    const over = (top: number[], under: number[]): number[] => {
      const a = top[3] ?? 1;
      return [0, 1, 2].map(
        (i) => (top[i] ?? 0) * a + (under[i] ?? 0) * (1 - a),
      );
    };
    /** The colour behind an element: the first opaque background up the tree, blending translucent ones. */
    const behind = (el: Element): number[] => {
      const layers: number[][] = [];
      for (let n: Element | null = el; n; n = n.parentElement) {
        const c = rgba(getComputedStyle(n).backgroundColor);
        if (c[3] > 0) layers.push(c);
        if (c[3] === 1) break;
      }
      return layers.reduceRight(
        (under, top) => over(top, under),
        [255, 255, 255, 1],
      );
    };
    const name = (el: Element): string => {
      const id = el.id ? `#${el.id}` : "";
      const cls =
        typeof el.className === "string" && el.className
          ? `.${el.className.split(" ")[0]}`
          : "";
      return `${el.tagName.toLowerCase()}${id}${cls}`;
    };
    const shown = (el: Element): boolean =>
      el.getClientRects().length > 0 &&
      getComputedStyle(el).visibility !== "hidden";

    const root = document.querySelector("#agent-app");
    if (!root) throw new Error("#agent-app is missing");
    const text = { px: Infinity, where: "" };
    const contrast = { ratio: Infinity, where: "" };
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const el = node.parentElement;
      if (!el || !node.textContent?.trim() || !shown(el)) continue;
      if (
        el.closest(
          'option, style, script, svg, :disabled, [aria-hidden="true"]',
        )
      )
        continue;
      const px = parseFloat(getComputedStyle(el).fontSize);
      if (px < text.px) {
        text.px = px;
        text.where = name(el);
      }
      const fg = rgba(getComputedStyle(el).color);
      const bg = behind(el);
      const [hi, lo] = [lum(over(fg, bg)), lum(bg)].sort((a, b) => b - a) as [
        number,
        number,
      ];
      const ratio = (hi + 0.05) / (lo + 0.05);
      if (ratio < contrast.ratio) {
        contrast.ratio = ratio;
        contrast.where = `${name(el)}, ${getComputedStyle(el).color} on rgb(${bg.slice(0, 3).map(Math.round).join(", ")})`;
      }
    }
    const control = { px: Infinity, where: "" };
    for (const el of root.querySelectorAll(
      'button, summary, select, input:not([type="checkbox"], [type="radio"], [type="hidden"])',
    )) {
      if (!shown(el)) continue;
      const h = el.getBoundingClientRect().height;
      if (h < control.px) {
        control.px = h;
        control.where = name(el);
      }
    }
    // What a token resolves to: a probe element reads it, so rem and var() are resolved by the browser.
    const probe = document.createElement("span");
    probe.style.cssText =
      "position:absolute;visibility:hidden;font-size:var(--ss-text-base, 1rem)";
    document.body.append(probe);
    const textPx = parseFloat(getComputedStyle(probe).fontSize);
    probe.remove();
    const bodyStyle = getComputedStyle(document.body);
    const tokens = {
      textPx,
      contrastMin: parseFloat(
        bodyStyle.getPropertyValue("--ss-contrast-min") || "4.5",
      ),
      bg: bodyStyle.getPropertyValue("--ss-bg").trim(),
      fg: bodyStyle.getPropertyValue("--ss-fg").trim(),
    };
    return { text, control, contrast, tokens };
  });
}

/** Open the home page with the chat showing a reply, so the message, status and form text are all on screen. */
async function openWithReply(page: Page): Promise<void> {
  await stubModel(page, [], REPLY);
  await openAssistant(page);
  await ask(page, "hello");
  await expect(page.getByText(REPLY)).toBeVisible();
}

for (const site of SITES) {
  test.describe(`${site}: the assistant panel follows the shaped mode`, () => {
    test.use({ baseURL: SITE_URLS[site] });

    for (const scheme of ["light", "dark"] as const) {
      test.describe(`${scheme} scheme`, () => {
        test.use({ colorScheme: scheme });

        test("large-simple: text at the mode size, controls at 64 px, contrast at the mode floor", async ({
          page,
        }) => {
          await openWithReply(page);
          const before = await measure(page);
          // Without a mode the runtime's own small text and short controls show. If they did not, this test would prove nothing.
          expect(
            before.text.px,
            `text before any mode (${before.text.where})`,
          ).toBeLessThan(16);
          expect(
            before.control.px,
            `control before any mode (${before.control.where})`,
          ).toBeLessThan(LARGE_MODE_MIN_TARGET_PX);

          await putModeOnBody(page, {
            mode: "large-simple",
            highContrast: false,
            targetPx: LARGE_MODE_MIN_TARGET_PX,
          });
          const after = await measure(page);
          expect(
            after.tokens.textPx,
            "the mode token --ss-text-base is defined on the ancestor",
          ).toBeGreaterThan(16);
          expect(
            after.text.px,
            `smallest text (${after.text.where})`,
          ).toBeGreaterThanOrEqual(after.tokens.textPx);
          expect(
            after.control.px,
            `smallest control (${after.control.where})`,
          ).toBeGreaterThanOrEqual(LARGE_MODE_MIN_TARGET_PX);
          expect(
            after.contrast.ratio,
            `lowest contrast (${after.contrast.where})`,
          ).toBeGreaterThanOrEqual(after.tokens.contrastMin);
        });

        test("high-contrast theme: the panel takes the mode colour pair at 7:1", async ({
          page,
        }) => {
          await openWithReply(page);
          await putModeOnBody(page, {
            mode: "large-simple",
            highContrast: true,
            targetPx: LARGE_MODE_MIN_TARGET_PX,
          });
          const panel = await measure(page);
          expect(
            panel.tokens.contrastMin,
            "the high-contrast theme asks for 7:1",
          ).toBeGreaterThanOrEqual(7);
          expect(
            panel.contrast.ratio,
            `lowest contrast (${panel.contrast.where})`,
          ).toBeGreaterThanOrEqual(panel.tokens.contrastMin);
          // The chat's own surface is the mode's background, not the site's scheme colour.
          const chatBg = await page
            .locator("#agent-app .ns-chat")
            .evaluate((el) => getComputedStyle(el).backgroundColor);
          const wanted = await page.evaluate((c) => {
            const el = document.createElement("i");
            el.style.backgroundColor = c;
            document.body.append(el);
            const resolved = getComputedStyle(el).backgroundColor;
            el.remove();
            return resolved;
          }, panel.tokens.bg);
          expect(chatBg).toBe(wanted);
        });
      });
    }
  });
}
