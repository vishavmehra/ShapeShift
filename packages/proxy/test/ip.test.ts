// S2-3: per-IP key. IPv4 is keyed in full; IPv6 on its /64 (first four hextets).
import { describe, expect, it } from 'vitest';
import { ipKey } from '../src/ip';

describe('ipKey', () => {
  it('keeps IPv4 whole', () => {
    expect(ipKey('203.0.113.7')).toBe('203.0.113.7');
    expect(ipKey(' 203.0.113.7 ')).toBe('203.0.113.7');
  });

  it('keys IPv6 on the /64, however the address is written', () => {
    const k = ipKey('2001:db8:1:2::1');
    expect(k).toBe('v6:2001:0db8:0001:0002');
    expect(ipKey('2001:DB8:1:2:ffff:abcd:1234:9')).toBe(k);
    expect(ipKey('2001:0db8:0001:0002:0000:0000:0000:0001')).toBe(k);
    expect(ipKey('2001:db8:1:2::')).toBe(k);
    expect(ipKey('2001:db8:1:3::1')).not.toBe(k);
    expect(ipKey('2001:db8:1:2::1%eth0')).toBe(k); // zone id ignored
  });

  it('expands :: correctly at the start, middle and end', () => {
    expect(ipKey('::1')).toBe('v6:0000:0000:0000:0000');
    expect(ipKey('::')).toBe('v6:0000:0000:0000:0000');
    expect(ipKey('fe80::1:2:3:4')).toBe('v6:fe80:0000:0000:0000');
    expect(ipKey('1:2:3:4:5:6:7::')).toBe('v6:0001:0002:0003:0004');
  });

  it('treats IPv4-mapped IPv6 as the IPv4 address, and converts other embedded IPv4 tails', () => {
    expect(ipKey('::ffff:203.0.113.7')).toBe('203.0.113.7');
    expect(ipKey('64:ff9b::203.0.113.7')).toBe('v6:0064:ff9b:0000:0000');
  });

  it('collapses garbage and missing values to one "unknown" key', () => {
    for (const bad of [null, '', 'not-an-ip', '1.2.3', '999.1.1.1', '1:2:3', '1::2::3', 'g::1', '12345::1', '1:2:3:4:5:6:7:8:9']) {
      expect(ipKey(bad), String(bad)).toBe('unknown');
    }
  });
});
