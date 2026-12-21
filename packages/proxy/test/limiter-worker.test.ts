// The ss-limiter Worker must start in workerd: a module with only a Durable Object class export is refused
// ("Cannot initialize ExportedHandler ... from an undefined or null value", proven with wrangler 4.176.0).
import { describe, expect, it } from 'vitest';
import * as worker from '../src/limiter-worker';
import { Limiter } from '../src/limiter-do';

describe('limiter-worker entry', () => {
  it('exports the Limiter class and a default handler that serves nothing', async () => {
    expect(worker.Limiter).toBe(Limiter);
    expect(typeof worker.default.fetch).toBe('function');
    const res = worker.default.fetch();
    expect(res.status).toBe(404);
    expect(await res.text()).toBe('');
  });
});
