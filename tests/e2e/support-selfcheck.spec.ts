/**
 * Negative controls for the verifier itself: a checker that cannot fail proves nothing.
 * Uses inline pages, no site and no server.
 */
import { expect, test } from '@playwright/test';
import { axeFindings, expectAxeClean, forcedColorsContrastFindings } from '../support/a11y';
import { expectFocusOnScreenHeading } from '../support/focus';

const page = (body: string) => `<!doctype html><html lang="en"><head><title>t</title></head><body><main>${body}</main></body></html>`;

test.describe('support: axe helper', () => {
  test('a clean page passes', async ({ page: p }) => {
    await p.setContent(page('<h1>Hello</h1>'));
    await expectAxeClean(p, 'selfcheck clean');
  });

  test('a violation fails and names the rule', async ({ page: p }) => {
    await p.setContent(page('<h1>Hello</h1><img src="x.png">'));
    await expect(expectAxeClean(p, 'selfcheck violation')).rejects.toThrow(/violation image-alt/);
  });

  test('an incomplete (needs review) also fails', async ({ page: p }) => {
    await p.setContent(page('<h1>Hello</h1><p style="color:#777;background-image:linear-gradient(#fff,#000)">Text</p>'));
    const findings = await axeFindings(p);
    expect(findings.some((f) => f.startsWith('incomplete color-contrast'))).toBe(true);
    await expect(expectAxeClean(p, 'selfcheck incomplete')).rejects.toThrow(/incomplete color-contrast/);
  });
});

test.describe('support: focus helper', () => {
  test('passes when the h1 (tabindex -1) has focus', async ({ page: p }) => {
    await p.setContent(page('<h1 tabindex="-1">Choose a room</h1>'));
    await p.getByRole('heading', { level: 1 }).focus();
    await expectFocusOnScreenHeading(p, { name: /choose a room/i });
  });

  test('fails when focus is elsewhere', async ({ page: p }) => {
    await p.setContent(page('<h1 tabindex="-1">Choose a room</h1><button>Next</button>'));
    await p.getByRole('button', { name: 'Next' }).focus();
    await expect(expectFocusOnScreenHeading(p, { timeout: 300 })).rejects.toThrow();
  });

  test('fails when the h1 lacks tabindex -1', async ({ page: p }) => {
    await p.setContent(page('<h1 tabindex="0">Choose a room</h1>'));
    await p.getByRole('heading', { level: 1 }).focus();
    await expect(expectFocusOnScreenHeading(p, { timeout: 300 })).rejects.toThrow();
  });
});

test.describe('support: forced-colors contrast check (replaces axe color-contrast)', () => {
  const measure = async (p: Parameters<typeof forcedColorsContrastFindings>[0], body: string) => {
    await p.setContent(page(body));
    return forcedColorsContrastFindings(p);
  };

  test('passes a readable control', async ({ page: p }) => {
    expect(await measure(p, '<button style="color:#000;background:#fff">Go</button>')).toEqual({ checked: 1, findings: [] });
  });

  test('fails low contrast and reports element and ratio', async ({ page: p }) => {
    const { findings } = await measure(p, '<button style="color:#777;background:#888">Low</button>');
    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatch(/button "Low" \| ratio 1\.\d\d:1 < 4\.5:1/);
  });

  test('walks up to the ancestor background when the control is transparent', async ({ page: p }) => {
    const { findings } = await measure(p, '<div style="background:#000"><button style="background:transparent;color:#111;border:0">Dark</button></div>');
    expect(findings).toHaveLength(1);
  });

  test('ignores a hidden control but fails closed on a background image', async ({ page: p }) => {
    expect(await measure(p, '<button style="visibility:hidden;color:#777;background:#888">x</button>')).toEqual({ checked: 0, findings: [] });
    const { findings } = await measure(p, '<button style="color:#fff;background-image:linear-gradient(#000,#fff)">Grad</button>');
    expect(findings[0]).toMatch(/cannot measure: background-image/);
  });

  test.describe('under forced colors', () => {
    test.use({ forcedColors: 'active' });

    test('the browser colours pass, with no axe color-contrast incomplete', async ({ page: p }) => {
      await p.setContent(page('<h1>Hi</h1><button style="color:#fff;background:#0b4a6f">Show rooms</button>'));
      await expectAxeClean(p, 'selfcheck forced colors');
    });

    test('a control that opts out of forced colours with low contrast fails', async ({ page: p }) => {
      await p.setContent(page('<h1>Hi</h1><button style="forced-color-adjust:none;color:#777;background:#888">Low</button>'));
      await expect(expectAxeClean(p, 'selfcheck forced low')).rejects.toThrow(
        /forced-colors contrast \| button [^|]*Low[^|]* \| ratio [\d.]+:1 < 4\.5:1/, // quotes arrive escaped in the diff
      );
    });

    test('other axe rules still run', async ({ page: p }) => {
      await p.setContent(page('<h1>Hi</h1><img src="x.png">'));
      await expect(expectAxeClean(p, 'selfcheck forced image')).rejects.toThrow(/violation image-alt/);
    });
  });
});
