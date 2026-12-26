/** CPU load for "loaded" measurements: one busy node process per CPU, killed by `stop()`. Started before the page, stopped after. */
import { spawn } from 'node:child_process';
import { cpus } from 'node:os';

export function burn(): { stop(): void } {
  const children = cpus().map(() => spawn('node', ['-e', 'for(;;){}'], { stdio: 'ignore' }));
  return { stop: () => children.forEach((c) => c.kill()) };
}
