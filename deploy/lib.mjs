// Small helpers shared by deploy/stage.mjs and deploy/smoke.mjs. Node only, no dependencies.
// The _headers reader models what Cloudflare Pages does with the file (docs/dependencies.md 12C.2, test/headers.test.mjs
// in each site): `*` is a splat that matches any characters, `:name` matches one path segment, a header set by two
// matching rules gets the values joined with ", ".
import { readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

/** Every file under `dir` as a forward-slash path relative to it, sorted. */
export function walk(dir, base = dir) {
  const out = [];
  for (const name of readdirSync(dir).sort()) {
    const file = join(dir, name);
    if (statSync(file).isDirectory()) out.push(...walk(file, base));
    else out.push(file.slice(base.length + 1).split('\\').join('/'));
  }
  return out;
}

/** [{ pattern, headers: [[name, value]] }] from the text of a _headers file. */
export function parseHeaders(text) {
  const rules = [];
  for (const line of text.split(/\r?\n/)) {
    if (line.trim() === '' || line.trimStart().startsWith('#')) continue;
    if (!/^\s/.test(line)) {
      rules.push({ pattern: line.trim(), headers: [] });
      continue;
    }
    const rule = rules.at(-1);
    const at = line.indexOf(':');
    if (rule && at > 0 && !line.trimStart().startsWith('!')) rule.headers.push([line.slice(0, at).trim(), line.slice(at + 1).trim()]);
  }
  return rules;
}

const escaped = (pattern) => pattern.replace(/[.+?^${}()|[\]\\]/g, '\\$&');
const toRegExp = (pattern) => new RegExp(`^${escaped(pattern).replace(/\*/g, '.*').replace(/:[A-Za-z_]\w*/g, '[^/]+')}$`);

/** lowercase header name -> value, merged over every rule that matches the URL path. */
export function expectedHeaders(rules, path) {
  const merged = new Map();
  for (const rule of rules) {
    if (!toRegExp(rule.pattern).test(path)) continue;
    for (const [name, value] of rule.headers) {
      const key = name.toLowerCase();
      merged.set(key, merged.has(key) ? `${merged.get(key)}, ${value}` : value);
    }
  }
  return merged;
}

/** The URL path Pages serves a file at: /index.html is /, /rooms.html is /rooms, anything else is itself. */
export function urlPath(file) {
  if (file === 'index.html') return '/';
  return `/${file.endsWith('.html') ? file.slice(0, -'.html'.length) : file}`;
}

/** The development origins that must never reach a deployed file (D-134). */
export const DEV_ORIGIN = /(localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\])/i;

/** The reference runtime keeps its own mentions of localhost; it is pinned byte for byte (R1, tools/runtime-integrity.json). */
export const isRuntimeFile = (file) => file.startsWith('runtime/');

export const mb = (bytes) => `${(bytes / 1024 / 1024).toFixed(2)} MiB`;
