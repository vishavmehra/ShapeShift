// The owner side of "one script and a flow file" (T-260; mental-model 21.6). A fixture owner has what any agentic site already has, its action
// contracts, and nothing of SHAPESHIFT's. The CLI half of adopting is then one command that writes the flow file, and `lint` checks it:
//   shapeshift infer --write      writes shapeshift-flows.json from the contracts (the owner reviews the diff it prints)
//   shapeshift lint               checks it against the same contracts
// This file proves exactly that half. The page half (a single script tag that loads the engine, its schema, copy and audit files) is core boot and
// config work, not the CLI's; the hotel and the taxi still use several glue files, so this test does not claim it.
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { run } from '../src/cli';
import { captureIo, cleanTempSites, tempTaxi } from './helpers';

vi.setConfig({ testTimeout: 60_000 });
afterAll(cleanTempSites);

const FLOW = 'shapeshift-flows.json';
const files = (dir: string): string[] => readdirSync(dir, { recursive: true }).map((p) => String(p).replaceAll('\\', '/')).sort();

describe('an owner with actions and no flow file', () => {
  it('`infer` alone writes nothing: the owner reads a diff first', async () => {
    const dir = tempTaxi();
    const before = files(dir);
    const io = captureIo();
    expect(await run(['infer', dir], {}, io, process.cwd())).toBe(0);
    expect(files(dir)).toEqual(before);
    expect(io.outText()).toContain('Nothing is written without --write');
  });

  it('`infer --write` adds exactly one file, the flow file, and `lint` passes it', async () => {
    const dir = tempTaxi();
    const before = files(dir);
    expect(before).not.toContain(FLOW);
    expect(await run(['infer', dir, '--write'], {}, captureIo(), process.cwd())).toBe(0);
    expect(files(dir).filter((f) => !before.includes(f))).toEqual([FLOW]);
    const lint = captureIo();
    expect(await run(['lint', dir], {}, lint, process.cwd())).toBe(0);
    expect(lint.outText()).toContain('no violations');
  });

  it('the flow file is the owner\'s to edit: infer again changes nothing, and says the file already matches', async () => {
    const dir = tempTaxi();
    await run(['infer', dir, '--write'], {}, captureIo(), process.cwd());
    const first = readFileSync(join(dir, FLOW), 'utf8');
    const again = captureIo();
    expect(await run(['infer', dir, '--write'], {}, again, process.cwd())).toBe(0);
    expect(readFileSync(join(dir, FLOW), 'utf8')).toBe(first);
    expect(again.outText()).toContain('already matches the draft');
  });
});
