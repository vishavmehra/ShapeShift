// A stand-in for the few DOM calls the debug panel and its extension make (the node test environment has no document). The real layout, focus and
// drag-and-drop are looked at in a browser (the panel files carry `VERIFY IN BROWSER`); here the tree the code builds is read back.
export class FakeEl {
  readonly attrs = new Map<string, string>();
  kids: FakeEl[] = [];
  parent: FakeEl | null = null;
  textContent = '';
  open = false;
  value = '';
  files: { item(index: number): { text(): Promise<string> } | null } | null = null;
  readonly props = new Map<string, string>();
  readonly style = { setProperty: (name: string, value: string): void => void this.props.set(name, value) };
  readonly listeners = new Map<string, ((event: unknown) => void)[]>();
  constructor(readonly tag: string) {}
  setAttribute(name: string, value: string): void {
    this.attrs.set(name, value);
  }
  append(...children: FakeEl[]): void {
    for (const child of children) {
      child.parent = this;
      this.kids.push(child);
    }
  }
  replaceChildren(...children: FakeEl[]): void {
    this.kids = [];
    this.append(...children);
  }
  addEventListener(type: string, listener: (event: unknown) => void): void {
    this.listeners.set(type, [...(this.listeners.get(type) ?? []), listener]);
  }
  remove(): void {
    if (this.parent !== null) this.parent.kids = this.parent.kids.filter((k) => k !== this);
    this.parent = null;
  }
  click(): void {
    this.fire('click');
  }
  fire(type: string, event: unknown = { preventDefault: () => undefined }): void {
    for (const listener of this.listeners.get(type) ?? []) listener(event);
  }
}

export const fakeDoc = (search = ''): { doc: Document; body: FakeEl } => {
  const body = new FakeEl('body');
  const doc = {
    defaultView: { location: { search } },
    body,
    createElement: (tag: string) => new FakeEl(tag),
  };
  return { doc: doc as unknown as Document, body };
};

/** Every element under `el`, `el` first. */
export const walk = (el: FakeEl): FakeEl[] => [el, ...el.kids.flatMap(walk)];
/** Every non-empty text under `el`, in order. */
export const texts = (el: FakeEl): string[] => walk(el).map((e) => e.textContent).filter((t) => t !== '');
export const byTag = (el: FakeEl, tag: string): FakeEl[] => walk(el).filter((e) => e.tag === tag);
