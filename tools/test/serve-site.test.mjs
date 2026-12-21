// tools/serve-site.mjs (the Stage 1 rehearsal's server) and the rehearsal's own gate.
import { spawn, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { headersFor, parseHeaders } from '../serve-site.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const scratch = [];
afterEach(() => scratch.splice(0).forEach((dir) => rmSync(dir, { recursive: true, force: true })));

describe('_headers rules', () => {
  const rules = parseHeaders(
    [
      '# a comment',
      '/',
      '  X-Page: home',
      '/room*',
      '  Content-Security-Policy: default-src \'self\'',
      '/agent-manifest.json',
      '  Access-Control-Allow-Origin: *',
      '/item/:id',
      '  X-Item: yes',
      '/both*',
      '  X-Many: a',
      '/both-x',
      '  X-Many: b',
    ].join('\r\n'),
  );
  const names = (path) => headersFor(rules, path).map(([name]) => name);

  it('matches the exact path, a splat, and a ":name" segment, and nothing else', () => {
    expect(names('/')).toEqual(['X-Page']);
    expect(names('/rooms')).toEqual(['Content-Security-Policy']);
    expect(names('/rooms.html')).toEqual(['Content-Security-Policy']);
    expect(names('/item/7')).toEqual(['X-Item']);
    expect(names('/item/7/8')).toEqual([]);
    expect(names('/agent-manifest.json')).toEqual(['Access-Control-Allow-Origin']);
    expect(names('/agent-manifest.jsonx')).toEqual([]);
    expect(names('/data/rooms.json')).toEqual([]); // no CORS header on any other path
  });
  it('joins a header that several rules set with a comma', () => {
    expect(headersFor(rules, '/both-x')).toEqual([['X-Many', 'a, b']]);
  });
});

describe('the server', () => {
  async function serve(files) {
    const dir = mkdtempSync(join(tmpdir(), 'ss-serve-'));
    scratch.push(dir);
    for (const [rel, text] of Object.entries(files)) {
      mkdirSync(dirname(join(dir, rel)), { recursive: true });
      writeFileSync(join(dir, rel), text);
    }
    const child = spawn(process.execPath, [join(root, 'tools/serve-site.mjs'), dir, '--port', '0'], { stdio: ['ignore', 'pipe', 'inherit'] });
    const url = await new Promise((done) => {
      let seen = '';
      child.stdout.on('data', (c) => {
        seen += c;
        const m = seen.match(/Open (http:\/\/\S+)/);
        if (m) done(m[1]);
      });
    });
    return { url, stop: () => child.kill() };
  }

  it('sends exactly the headers its _headers file asks for, serves /rooms from rooms.html, and stays inside the folder', async () => {
    const site = await serve({
      '_headers': '/agent-manifest.json\n  Access-Control-Allow-Origin: *\n/room*\n  X-Frame-Options: DENY\n',
      'agent-manifest.json': '{}',
      'rooms.html': '<h1>rooms</h1>',
      'index.html': '<h1>home</h1>',
      'secret.txt': 'x',
    });
    try {
      const manifest = await fetch(`${site.url}agent-manifest.json`);
      expect(manifest.headers.get('access-control-allow-origin')).toBe('*');
      const rooms = await fetch(`${site.url}rooms`);
      expect(rooms.status).toBe(200);
      expect(await rooms.text()).toContain('rooms');
      expect(rooms.headers.get('x-frame-options')).toBe('DENY');
      expect(rooms.headers.get('access-control-allow-origin')).toBeNull(); // CORS only where the file says
      expect((await fetch(site.url)).status).toBe(200); // / is index.html
      expect((await fetch(`${site.url}missing.json`)).status).toBe(404);
      expect((await fetch(`${site.url}..%2f..%2fetc/passwd`)).status).toBe(403); // an encoded "../" cannot leave the folder
      expect((await fetch(site.url, { method: 'POST' })).status).toBe(405);
    } finally {
      site.stop();
    }
  });
});

describe('stage1 rehearsal', () => {
  it('refuses a clone that is not the pinned commit before starting anything', () => {
    const empty = mkdtempSync(join(tmpdir(), 'ss-no-clone-'));
    scratch.push(empty);
    const r = spawnSync(process.execPath, [join(root, 'tools/stage1-rehearsal.mjs')], { encoding: 'utf8', env: { ...process.env, AGENTIC_WEB_CLONE: empty } });
    expect(r.status).toBe(1);
    expect(`${r.stdout}${r.stderr}`).toMatch(/not a checkout of the pinned commit/);
  });
});
