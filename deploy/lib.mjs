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
  if (file === 'index.html' || file.endsWith('/index.html')) return `/${file.slice(0, -'index.html'.length)}`; // Pages serves a folder's index.html at the folder (308 otherwise)
  return `/${file.endsWith('.html') ? file.slice(0, -'.html'.length) : file}`;
}

/** The development origins that must never reach a deployed file (D-134). */
export const DEV_ORIGIN = /(localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\])/i;

/** The reference runtime keeps its own mentions of localhost; it is pinned byte for byte (R1, tools/runtime-integrity.json). */
export const isRuntimeFile = (file) => file.startsWith('runtime/');
/** Files whose bytes are pinned elsewhere, so a text scan of them proves nothing: the runtime, and the model weights checked against
 * tools/models.lock.json (a tokenizer vocabulary has "localhost" as a word). */
export const isPinnedFile = (file) => isRuntimeFile(file) || file.startsWith('shapeshift/models/');

export const mb = (bytes) => `${(bytes / 1024 / 1024).toFixed(2)} MiB`;

/** The header a preview deployment adds next to the enforced policy (T-615; security.md section 8 "No inline script/style"). */
export const REPORT_ONLY = 'Content-Security-Policy-Report-Only';

/**
 * The text of a `_headers` file for a PREVIEW deployment: every rule that enforces a page policy allowing inline styles (`style-src 'self' 'unsafe-inline'`,
 * which the reference runtime needs, D-60) also gets a Report-Only copy of that policy WITHOUT 'unsafe-inline'. The browser then lists each inline style in its
 * console while the visitor-facing policy is unchanged. No `report-uri` or `report-to`: nothing is sent anywhere, so nothing is stored (privacy.md, H7).
 * Production is never given this (stage.mjs applies it only off the production branch). A file that already has the header is returned as it is.
 */
export function withReportOnly(text) {
  if (text.includes(`${REPORT_ONLY}:`)) return text;
  return text
    .split('\n')
    .flatMap((line) => {
      const m = /^(\s+)Content-Security-Policy:\s*(.*style-src 'self' 'unsafe-inline'.*?)(\r?)$/.exec(line);
      return m ? [line, `${m[1]}${REPORT_ONLY}: ${m[2].replace("style-src 'self' 'unsafe-inline'", "style-src 'self'")}${m[3]}`] : [line];
    })
    .join('\n');
}
