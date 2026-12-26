import { describe, expect, it } from 'vitest';
import { makeLog, sanitize } from '../src/log';
import type { LogEntry } from '../src/types';
import { MARKER } from './helpers';

const base: LogEntry = { event: 'chat', ts: 1, status: 200, latencyMs: 5 };

describe('log sanitiser (allowlist)', () => {
  it('keeps numbers, null and short tokens', () => {
    const e: LogEntry = { ...base, alias: 'ss-concierge', provider: 'nebius', visitor: 'abcdef0123456789', tokensIn: 10, tokensOut: null, outcome: 'ok', attempts: 1 };
    expect(sanitize(e)).toEqual(e);
  });

  it('drops free text, spaces, quotes, JSON, over-long strings, NaN and unknown fields', () => {
    const dirty = {
      ...base,
      reason: `${MARKER} is the visitor's question`,
      alias: '{"messages":[]}',
      provider: 'x'.repeat(65),
      tokensIn: Number.NaN,
      content: MARKER,
      messages: [{ content: MARKER }],
      cookie: 'ss_sid=abc.def',
      ip: '203.0.113.77',
    } as unknown as LogEntry;
    const out = sanitize(dirty);
    expect(Object.keys(out).sort()).toEqual(['event', 'latencyMs', 'status', 'ts']);
    expect(JSON.stringify(out)).not.toContain(MARKER);
  });

  it('makeLog writes exactly one JSON line per entry to its sink', () => {
    const lines: string[] = [];
    makeLog((l) => lines.push(l))({ ...base, reason: 'has spaces so it is dropped' } as unknown as LogEntry);
    expect(lines).toHaveLength(1);
    expect(JSON.parse(lines[0] ?? '')).toEqual({ event: 'chat', ts: 1, status: 200, latencyMs: 5 });
  });
});
