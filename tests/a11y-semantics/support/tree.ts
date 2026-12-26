/** Chromium's own accessibility tree, read over the DevTools protocol. Firefox and WebKit give a script no equivalent, so callers branch on the engine. */
import type { Page } from '@playwright/test';

export interface TreeNode {
  readonly role: string;
  readonly name: string;
  readonly ignored: boolean;
  readonly props: Readonly<Record<string, unknown>>;
}

interface RawNode {
  ignored?: boolean;
  role?: { value: string };
  name?: { value: string };
  properties?: { name: string; value: { value: unknown } }[];
}

// VERIFY IN CHROMIUM: CDP Accessibility.getFullAXTree returns { nodes } with role, name, ignored and properties (name/value pairs).
export async function chromiumTree(page: Page): Promise<TreeNode[]> {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Accessibility.enable');
  const { nodes } = (await cdp.send('Accessibility.getFullAXTree')) as { nodes: RawNode[] };
  await cdp.detach();
  return nodes
    .filter((n) => n.ignored !== true)
    .map((n) => ({
      role: n.role?.value ?? '',
      name: n.name?.value ?? '',
      ignored: false,
      props: Object.fromEntries((n.properties ?? []).map((p) => [p.name, p.value.value])),
    }));
}
