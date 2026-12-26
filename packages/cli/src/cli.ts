// Command dispatch. `run` takes its inputs (argv, environment, output, cwd) as arguments so tests
// can drive it without a process; src/index.ts is the only file that touches `process`.
import { parseArgs } from 'node:util';
import { resolve } from 'node:path';
import { askFor, audit, build, sign } from './build-commands';
import { buildOptions } from './build-options';
import { DEFAULT_SITE, EXIT } from './config';
import { floor, infer, keygen, lint, report, verify } from './commands';
import { copy } from './copy-command';
import { hindi } from './hindi-command';
import type { WriterClient } from './copy-writer';
import { CliError } from './errors';
import { HELP, MSG } from './messages';
import { pipeline } from './pipeline';
import { previousSet } from './build-commands';
import { regress } from './regress';

export interface Io {
  out(text: string): void;
  err(text: string): void;
}

export type Env = Readonly<Record<string, string | undefined>>;

const COMMANDS = ['build', 'audit', 'sign', 'infer', 'lint', 'floor', 'regress', 'hindi', 'report', 'verify', 'keygen', 'copy', 'pipeline'] as const;
type Command = (typeof COMMANDS)[number];
const isCommand = (c: string): c is Command => (COMMANDS as readonly string[]).includes(c);

/** Things a test replaces: the model call of `copy`. */
export interface RunDeps {
  readonly writer?: WriterClient;
}

export async function run(argv: readonly string[], env: Env, io: Io, cwd: string, deps: RunDeps = {}): Promise<number> {
  try {
    const { values, positionals } = parseArgs({
      args: [...argv],
      allowPositionals: true,
      options: {
        help: { type: 'boolean', short: 'h' },
        ts: { type: 'string' },
        'key-id': { type: 'string' },
        write: { type: 'boolean' },
        json: { type: 'boolean' },
        out: { type: 'string' },
        seed: { type: 'string' },
        evals: { type: 'string' },
        'no-search': { type: 'boolean' },
        'llm-proposals': { type: 'boolean' },
        locale: { type: 'string' },
        'dry-run': { type: 'boolean' },
      },
    });
    const [command, site, ...extra] = positionals;
    if (values.help === true || command === undefined) {
      io.out(HELP);
      return command === undefined && values.help !== true ? EXIT.usage : EXIT.ok;
    }
    if (extra.length > 0 || !isCommand(command)) throw new CliError(MSG.unknownCommand(command));
    if (command === 'keygen') return keygen(values.out === undefined ? undefined : resolve(cwd, values.out), io);
    const siteDir = resolve(cwd, site ?? DEFAULT_SITE);
    switch (command) {
      case 'build':
        return await build(siteDir, { seed: values.seed, evals: values.evals, noSearch: values['no-search'] }, io, askFor(values['llm-proposals'], env, deps.writer));
      case 'audit':
        return await audit(siteDir, io);
      case 'sign':
        return await sign(siteDir, { ts: values.ts, keyId: values['key-id'] }, env, io);
      case 'infer':
        return await infer(siteDir, values.write === true, io);
      case 'lint':
        return await lint(siteDir, values.json === true, io);
      case 'floor':
        return await floor(siteDir, io);
      case 'regress':
        return await regress(siteDir, buildOptions({ seed: values.seed, evals: values.evals }, previousSet(siteDir)), io);
      case 'hindi':
        return await hindi(siteDir, io);
      case 'report':
        return await report(siteDir, io);
      case 'pipeline':
        return await pipeline(siteDir, { seed: values.seed, evals: values.evals, noSearch: values['no-search'], ts: values.ts, keyId: values['key-id'] }, env, io, askFor(values['llm-proposals'], env, deps.writer));
      case 'copy':
        return await copy(siteDir, { locale: values.locale, dryRun: values['dry-run'] === true }, env, io, deps.writer);
      case 'verify':
        return await verify(siteDir, io);
    }
  } catch (e) {
    if (e instanceof CliError) {
      io.err(e.message);
      return e.exitCode;
    }
    // parseArgs throws a TypeError naming the bad option, never a value from the environment.
    if (e instanceof TypeError) {
      io.err(MSG.unknownOption(e.message));
      return EXIT.usage;
    }
    throw e;
  }
}
