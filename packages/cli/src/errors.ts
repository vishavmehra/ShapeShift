// A failure the CLI reports on stderr and turns into an exit code. The message names files, steps
// and rule ids only: never a key, a value from a profile or text from a copy table.
import { EXIT } from './config';

export class CliError extends Error {
  readonly exitCode: number;
  constructor(message: string, exitCode: number = EXIT.usage) {
    super(message);
    this.name = 'CliError';
    this.exitCode = exitCode;
  }
}
