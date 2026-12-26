// Copy lookup shared by the page generator (Node) and the pages (browser). Copy tables follow
// docs/content.md 3.1: { "key": { "text": "... ⟦N1⟧ ..." } }. Same helper as the other sites.
export function makeCopy(table) {
  const entry = (key) => {
    const e = table[key];
    if (!e || typeof e.text !== "string") throw new Error(`Missing copy key: ${key}`);
    return e.text;
  };
  const fill = (text, params = {}, key = "") =>
    text.replace(/⟦([A-Z]\d+)⟧/g, (_, name) => {
      if (!(name in params)) throw new Error(`Missing param ${name} for copy key ${key}`);
      return String(params[name]);
    });
  /** Look up a key and fill its placeholders. */
  const t = (key, params) => fill(entry(key), params, key);
  return { t, has: (key) => key in table };
}
