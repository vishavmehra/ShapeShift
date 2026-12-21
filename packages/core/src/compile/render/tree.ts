// The screen as data: a tree of catalog elements with string attributes and plain-data properties.
// Building the tree is pure (testable in Node); `mount` turns it into DOM with createElement,
// setAttribute and property assignment only, never markup (R4). Nothing but a copy key or a bound
// data value ever becomes a string in it.
export interface Tree {
  /** A catalog element (`ss-*`) or the screen wrapper `div`. */
  readonly tag: string;
  readonly attrs: Readonly<Record<string, string>>;
  /** Set as JS properties (`items`, `groups`), because they are data, not attributes. */
  readonly props?: Readonly<Record<string, unknown>>;
  readonly children?: readonly Tree[];
}

type Optional<T> = { readonly [K in keyof T]?: T[K] | undefined };

/** A tree node; attributes given as `undefined` are left out, `true` is a boolean attribute. */
export function el(
  tag: string,
  attrs: Optional<Record<string, string | boolean>> = {},
  rest: { readonly props?: Readonly<Record<string, unknown>>; readonly children?: readonly Tree[] } = {},
): Tree {
  const clean: Record<string, string> = {};
  for (const [k, v] of Object.entries(attrs)) {
    if (v === true) clean[k] = '';
    else if (typeof v === 'string') clean[k] = v;
  }
  return { tag, attrs: clean, ...(rest.props === undefined ? {} : { props: rest.props }), ...(rest.children === undefined ? {} : { children: rest.children }) };
}

/**
 * Builds the elements in `doc`'s realm. A catalog element must already be defined in that realm
 * (an element made before its definition would keep expando properties that shadow the setters),
 * so an undefined one throws instead of rendering a dead control.
 */
export function mount(doc: Document, tree: Tree): HTMLElement {
  if (tree.tag.startsWith('ss-') && doc.defaultView?.customElements.get(tree.tag) === undefined) {
    throw new Error(`${tree.tag} is not defined in this document`);
  }
  const node = doc.createElement(tree.tag);
  for (const [k, v] of Object.entries(tree.attrs)) node.setAttribute(k, v);
  for (const child of tree.children ?? []) node.append(mount(doc, child));
  // Properties last: components draw from them when connected, and again when assigned while connected.
  for (const [k, v] of Object.entries(tree.props ?? {})) Reflect.set(node, k, v);
  return node;
}
